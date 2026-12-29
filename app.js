// --- CONFIGURAÇÃO: FOTOS SALVAS NA PASTA 'rostos/' ---
const FOTOS_NA_PASTA = [
    { nome: "Aléssio", funcao: "Professor", foto: "rostos/alessio.jpg" }
    // Adicione mais pessoas seguindo o padrão acima:
    // { nome: "Ana Silva", funcao: "Aluno", foto: "rostos/ana.jpg" },
];

const CHAVE_STORAGE = 'campusid_chamada_atual';

// Elementos das abas
const tabMonitoramento = document.getElementById('tabMonitoramento');
const tabAdmin = document.getElementById('tabAdmin');
const viewMonitoramento = document.getElementById('viewMonitoramento');
const viewAdmin = document.getElementById('viewAdmin');

// Elementos do monitoramento e Excel
const video = document.getElementById('video');
const videoCapture = document.getElementById('videoCapture');
const statusDiv = document.getElementById('status');
const uploadExcel = document.getElementById('uploadExcel');
const exportExcelBtn = document.getElementById('exportExcel');
const btnLimparChamada = document.getElementById('btnLimparChamada');
const chamadaBody = document.getElementById('chamada-body');

// Elementos do Admin
const cadastroForm = document.getElementById('cadastroForm');
const btnTirarFoto = document.getElementById('btnTirarFoto');
const canvasPreview = document.getElementById('canvasPreview');
const captureStatus = document.getElementById('captureStatus');
const btnSalvarCadastro = document.getElementById('btnSalvarCadastro');
const usuariosBody = document.getElementById('usuarios-cadastrados-body');

// Estado global
let faceMatcher = null;
let db = null;
let fotoCapturadaBase64 = null;
let streamMonitoramento = null;
let streamCadastro = null;
let listaDeChamada = [];
let wakeLock = null;
let loopMonitoramento = null;

// --- 1. BANCO DE DADOS LOCAL (IndexedDB) ---
function inicializarBancoDados() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("CampusID_DB", 1);

        request.onupgradeneeded = (e) => {
            db = e.target.result;
            if (!db.objectStoreNames.contains("usuarios")) {
                db.createObjectStore("usuarios", { keyPath: "id", autoIncrement: true });
            }
        };

        request.onsuccess = (e) => {
            db = e.target.result;
            resolve();
        };

        request.onerror = () => reject("Erro ao abrir banco de dados local.");
    });
}

// --- 2. PERSISTÊNCIA DA CHAMADA (localStorage) ---
function salvarChamadaLocal() {
    localStorage.setItem(CHAVE_STORAGE, JSON.stringify(listaDeChamada));
}

function carregarChamadaLocal() {
    const dadosSalvos = localStorage.getItem(CHAVE_STORAGE);
    if (!dadosSalvos) return;

    try {
        listaDeChamada = JSON.parse(dadosSalvos);
        if (listaDeChamada.length > 0) {
            renderizarTabelaChamada();
            exportExcelBtn.disabled = false;
        }
    } catch (err) {
        console.error('Erro ao ler chamada salva:', err);
    }
}

// --- 3. GERENCIAMENTO DE ABAS E CÂMERAS ---
tabMonitoramento.addEventListener('click', () => {
    tabAdmin.classList.remove('active');
    tabMonitoramento.classList.add('active');
    viewAdmin.classList.remove('active');
    viewMonitoramento.classList.add('active');
    desligarCamera(streamCadastro);
    iniciarCameraMonitoramento();
});

tabAdmin.addEventListener('click', () => {
    tabMonitoramento.classList.remove('active');
    tabAdmin.classList.add('active');
    viewMonitoramento.classList.remove('active');
    viewAdmin.classList.add('active');
    desligarCamera(streamMonitoramento);
    iniciarCameraCadastro();
    listarUsuariosCadastrados();
});

function desligarCamera(stream) {
    if (stream) {
        stream.getTracks().forEach(track => track.stop());
    }
}

async function manterTelaAcesa() {
    if ('wakeLock' in navigator) {
        try {
            wakeLock = await navigator.wakeLock.request('screen');
        } catch (err) {
            console.warn('Não foi possível manter a tela acesa:', err);
        }
    }
}

function iniciarCameraMonitoramento() {
    const constraints = {
        video: {
            facingMode: { ideal: "environment" }, // Câmera traseira no celular
            width: { ideal: 1280 },
            height: { ideal: 720 }
        },
        audio: false
    };

    navigator.mediaDevices.getUserMedia(constraints)
        .then(stream => {
            streamMonitoramento = stream;
            video.srcObject = stream;
            manterTelaAcesa();
        })
        .catch(err => {
            console.error("Erro na câmera de monitoramento:", err);
            statusDiv.innerText = "Erro ao acessar a câmera. Verifique as permissões.";
            statusDiv.className = "status-loading";
        });
}

function iniciarCameraCadastro() {
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false })
        .then(stream => {
            streamCadastro = stream;
            videoCapture.srcObject = stream;
        })
        .catch(err => console.error("Erro na câmera de cadastro:", err));
}

// --- 4. INICIALIZAÇÃO DA IA ---
async function iniciarAplicativo() {
    carregarChamadaLocal();

    try {
        await inicializarBancoDados();

        const MODEL_URL = 'https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@master/weights';
        statusDiv.innerText = "Carregando modelos de Inteligência Artificial...";

        await faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL);
        await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
        await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL);
        await faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL);
        await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL); // NOVO: melhor para celular/Firefox
        await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
        await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL);

        await atualizarFaceMatcher();

        statusDiv.innerText = "Sistema Pronto! Aponte a câmera para a turma.";
        statusDiv.className = "status-ready";

        iniciarCameraMonitoramento();
    } catch (err) {
        console.error("Erro ao iniciar IA:", err);
        statusDiv.innerText = "Erro ao carregar inteligência artificial.";
        statusDiv.className = "status-loading";
    }
}

// --- 5. ENGINE DE RECONHECIMENTO HÍBRIDO (Pasta + IndexedDB) ---
async function atualizarFaceMatcher() {
    statusDiv.innerText = "Sincronizando assinaturas faciais...";

    // 1. Fotos da pasta fixa 'rostos/'
    const descritoresPasta = await Promise.all(
        FOTOS_NA_PASTA.map(async u => {
            try {
                const img = await faceapi.fetchImage(u.foto);
                const detection = await faceapi.detectSingleFace(img).withFaceLandmarks().withFaceDescriptor();
                if (detection) {
                    return new faceapi.LabeledFaceDescriptors(`${u.nome}|${u.funcao}`, [detection.descriptor]);
                }
            } catch (e) {
                console.warn(`Não foi possível carregar a foto da pasta: ${u.foto}`);
            }
            return null;
        })
    );

    // 2. Fotos salvas no Painel Admin (IndexedDB)
    const transaction = db.transaction(["usuarios"], "readonly");
    const store = transaction.objectStore("usuarios");
    const request = store.getAll();

    return new Promise((resolve) => {
        request.onsuccess = async () => {
            const usuariosBanco = request.result;

            const descritoresBanco = await Promise.all(
                usuariosBanco.map(async u => {
                    try {
                        const img = await faceapi.fetchImage(u.foto);
                        const detection = await faceapi.detectSingleFace(img).withFaceLandmarks().withFaceDescriptor();
                        if (detection) {
                            return new faceapi.LabeledFaceDescriptors(`${u.nome}|${u.funcao}`, [detection.descriptor]);
                        }
                    } catch (e) {
                        console.error("Erro ao ler foto do banco:", e);
                    }
                    return null;
                })
            );

            const todosDescritores = [...descritoresPasta, ...descritoresBanco].filter(d => d !== null);

            if (todosDescritores.length > 0) {
                // Tolerância 0.60 otimizada para rostos em sala de aula
                faceMatcher = new faceapi.FaceMatcher(todosDescritores, 0.60);
            } else {
                faceMatcher = null;
            }
            resolve();
        };
    });
}

// --- 6. LOOP DE RECONHECIMENTO MÚLTIPLO EM TEMPO REAL ---
video.addEventListener('play', () => {
    const canvas = document.getElementById('overlay');
    const displaySize = { width: video.videoWidth || 640, height: video.videoHeight || 480 };
    faceapi.matchDimensions(canvas, displaySize);

    // Opções otimizadas para vários rostos pequenos/distantes
    const opcoesDetector = new faceapi.SsdMobilenetv1Options({
        minConfidence: 0.35,
        maxResults: 50
    });

    if (loopMonitoramento) clearInterval(loopMonitoramento);

    loopMonitoramento = setInterval(async () => {
        if (!faceMatcher || !viewMonitoramento.classList.contains('active')) return;

        const detections = await faceapi
            .detectAllFaces(video, opcoesDetector)
            .withFaceLandmarks()
            .withFaceDescriptors();

        const resizedDetections = faceapi.resizeResults(detections, displaySize);
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        resizedDetections.forEach(detection => {
            const result = faceMatcher.findBestMatch(detection.descriptor);
            let label = "Desconhecido";

            if (result.label !== 'unknown') {
                [label] = result.label.split('|');
                marcarPresencaNaLista(label);
            }

            const box = detection.detection.box;
            const drawBox = new faceapi.draw.DrawBox(box, { label });
            drawBox.draw(canvas);
        });
    }, 1200); // Intervalo equilibrado para celular (1,2s)
});

// --- 7. LÓGICA DO EXCEL E TABELA DE CHAMADA ---
uploadExcel.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        const data = new Uint8Array(event.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheet = workbook.SheetNames[0];
        const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet]);

        listaDeChamada = rows.map(row => {
            const nomeAluno = row.Nome || row.nome || row.Aluno || Object.values(row)[0];
            return {
                nome: String(nomeAluno || "").trim(),
                status: 'Ausente',
                horario: '-'
            };
        }).filter(item => item.nome !== "");

        renderizarTabelaChamada();
        salvarChamadaLocal();
        exportExcelBtn.disabled = listaDeChamada.length === 0;
    };
    reader.readAsArrayBuffer(file);
});

function atualizarResumoChamada() {
    const total = listaDeChamada.length;
    const presentes = listaDeChamada.filter(a => a.status === 'Presente').length;
    const ausentes = total - presentes;

    document.getElementById('count-total').innerText = total;
    document.getElementById('count-presentes').innerText = presentes;
    document.getElementById('count-ausentes').innerText = ausentes;
}

function renderizarTabelaChamada() {
    chamadaBody.innerHTML = "";

    if (listaDeChamada.length === 0) {
        chamadaBody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:#94a3b8;">Importe uma planilha Excel para começar</td></tr>';
        atualizarResumoChamada();
        return;
    }

    listaDeChamada.forEach((aluno, index) => {
        const tr = document.createElement('tr');
        const isPresente = aluno.status === 'Presente';
        const badgeClass = isPresente ? 'badge-presente' : 'badge-ausente';
        const btnTexto = isPresente ? 'Marcar Falta' : 'Dar Presença';
        const btnClass = isPresente ? 'btn-toggle btn-marcar-falta' : 'btn-toggle btn-marcar-presente';

        tr.innerHTML = `
            <td><strong>${aluno.nome}</strong></td>
            <td><span class="${badgeClass}">${aluno.status}</span></td>
            <td>${aluno.horario}</td>
            <td>
                <button class="${btnClass}" onclick="alternarPresencaManual(${index})">
                    ${btnTexto}
                </button>
            </td>
        `;
        chamadaBody.appendChild(tr);
    });

    atualizarResumoChamada();
}

function marcarPresencaNaLista(nomeReconhecido) {
    const normalizar = (txt) => txt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const alvo = normalizar(nomeReconhecido);

    let houveMudanca = false;

    listaDeChamada.forEach(aluno => {
        if (normalizar(aluno.nome) === alvo && aluno.status !== 'Presente') {
            aluno.status = 'Presente';
            aluno.horario = new Date().toLocaleTimeString('pt-BR');
            houveMudanca = true;
        }
    });

    if (houveMudanca) {
        renderizarTabelaChamada();
        salvarChamadaLocal();
    }
}

window.alternarPresencaManual = (index) => {
    const aluno = listaDeChamada[index];
    if (!aluno) return;

    if (aluno.status === 'Presente') {
        aluno.status = 'Ausente';
        aluno.horario = '-';
    } else {
        aluno.status = 'Presente';
        aluno.horario = `${new Date().toLocaleTimeString('pt-BR')} (Manual)`;
    }

    renderizarTabelaChamada();
    salvarChamadaLocal();
};

exportExcelBtn.addEventListener('click', () => {
    const dataHoje = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');

    const dadosExportacao = listaDeChamada.map(a => ({
        "Nome do Aluno": a.nome,
        "Status": a.status,
        "Horário da Leitura": a.horario
    }));

    const worksheet = XLSX.utils.json_to_sheet(dadosExportacao);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Chamada");

    XLSX.writeFile(workbook, `Chamada_${dataHoje}.xlsx`);
});

btnLimparChamada.addEventListener('click', () => {
    if (confirm('Deseja apagar o progresso da chamada atual?')) {
        listaDeChamada = [];
        localStorage.removeItem(CHAVE_STORAGE);
        uploadExcel.value = "";
        exportExcelBtn.disabled = true;
        renderizarTabelaChamada();
    }
});

// --- 8. PAINEL ADMIN (CAPTURA E LISTAGEM) ---
btnTirarFoto.addEventListener('click', async () => {
    if (!videoCapture.videoWidth || !videoCapture.videoHeight) {
        captureStatus.innerText = "Aguarde a câmera carregar totalmente...";
        return;
    }

    canvasPreview.width = videoCapture.videoWidth;
    canvasPreview.height = videoCapture.videoHeight;

    const ctx = canvasPreview.getContext('2d');
    ctx.drawImage(videoCapture, 0, 0, canvasPreview.width, canvasPreview.height);

    canvasPreview.style.display = "block";
    canvasPreview.style.maxWidth = "100%";
    canvasPreview.style.height = "auto";

    captureStatus.innerText = "Validando enquadramento do rosto...";
    captureStatus.className = "";

    try {
        // 1ª tentativa: SsdMobilenetv1 (bem flexível)
        let detection = await faceapi.detectSingleFace(
            canvasPreview,
            new faceapi.SsdMobilenetv1Options({ minConfidence: 0.20 })
        );

        // 2ª tentativa (fallback ideal para Firefox Mobile e selfies de perto): TinyFaceDetector
        if (!detection) {
            detection = await faceapi.detectSingleFace(
                canvasPreview,
                new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.3 })
            );
        }

        if (detection) {
            fotoCapturadaBase64 = canvasPreview.toDataURL('image/jpeg', 0.85);
            captureStatus.innerText = "✔️ Rosto detectado com sucesso!";
            captureStatus.className = "text-success";
            btnSalvarCadastro.disabled = false;
        } else {
            fotoCapturadaBase64 = null;
            captureStatus.innerText = `❌ Nenhum rosto detectado (${canvasPreview.width}x${canvasPreview.height}). Afaste um pouco o celular.`;
            captureStatus.className = "text-danger";
            btnSalvarCadastro.disabled = true;
        }
    } catch (erro) {
        captureStatus.innerText = "Erro na IA: " + erro.message;
        captureStatus.className = "text-danger";
    }
});


cadastroForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!fotoCapturadaBase64) return;

    const novoUsuario = {
        nome: document.getElementById('cadNome').value.trim(),
        funcao: document.getElementById('cadFuncao').value,
        foto: fotoCapturadaBase64
    };

    const transaction = db.transaction(["usuarios"], "readwrite");
    const store = transaction.objectStore("usuarios");
    store.add(novoUsuario);

    transaction.oncomplete = async () => {
        alert("Usuário cadastrado perfeitamente!");
        cadastroForm.reset();
        fotoCapturadaBase64 = null;
        btnSalvarCadastro.disabled = true;
        captureStatus.innerText = "";

        await atualizarFaceMatcher();
        listarUsuariosCadastrados();
    };
});

function listarUsuariosCadastrados() {
    usuariosBody.innerHTML = "";
    const transaction = db.transaction(["usuarios"], "readonly");
    const store = transaction.objectStore("usuarios");

    store.openCursor().onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
            const u = cursor.value;
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${u.nome}</td>
                <td>${u.funcao}</td>
                <td><button class="btn-danger" onclick="deletarUsuario(${u.id})">Excluir</button></td>
            `;
            usuariosBody.appendChild(tr);
            cursor.continue();
        }
    };
}

window.deletarUsuario = (id) => {
    if (confirm("Tem certeza que deseja remover este cadastro?")) {
        const transaction = db.transaction(["usuarios"], "readwrite");
        const store = transaction.objectStore("usuarios");
        store.delete(id);
        transaction.oncomplete = async () => {
            await atualizarFaceMatcher();
            listarUsuariosCadastrados();
        };
    }
};

// --- 9. SERVICE WORKER (PWA) ---
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js')
            .then(() => console.log('Service Worker registrado!'))
            .catch(err => console.warn('Erro ao registrar Service Worker:', err));
    });
}

// Iniciar tudo
iniciarAplicativo();
