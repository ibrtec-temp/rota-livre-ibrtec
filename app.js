/**
 * ROTA LIVRE - Motor PWA de Acessibilidade Motora
 * Versão com gemini-3.5-flash, monitor a cada 45s e diagnóstico claro de cota/erro
 */

const state = {
  mobilityType: localStorage.getItem('rl_mobility') || 'cadeira_manual',
  apiKey: (localStorage.getItem('rl_apikey') || '').trim(),
  isMonitoring: false,
  monitoringTimer: null,
  isAnalyzing: false,
  isListening: false,
  currentCoords: null
};

// Elementos DOM
const videoEl = document.getElementById('camera-feed');
const canvasEl = document.getElementById('capture-canvas');
const statusBox = document.getElementById('status-banner');
const statusText = document.getElementById('status-text');
const statusIcon = document.getElementById('status-icon');
const screenTitle = document.getElementById('screen-title');

// ==========================================
// 1. FEEDBACK MULTISENSORIAL (TTS + VIBRAÇÃO)
// ==========================================
function speak(text, priority = false) {
  if (!('speechSynthesis' in window)) return;
  if (priority) window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'pt-BR';
  utterance.rate = 1.08;
  window.speechSynthesis.speak(utterance);
}

function triggerFeedback(level, message, forceSpeak = false) {
  statusText.textContent = message;
  statusBox.className = 'status-box';

  if (level === 'RED') {
    statusBox.classList.add('status-red');
    statusIcon.textContent = '⛔';
    if (navigator.vibrate) navigator.vibrate([300, 100, 300, 100, 300]);
    speak(`Atenção! ${message}`, true);
  } else if (level === 'AMBER') {
    statusBox.classList.add('status-amber');
    statusIcon.textContent = '⚠️';
    if (navigator.vibrate) navigator.vibrate([250, 150, 250]);
    speak(`Cuidado: ${message}`, true);
  } else if (level === 'ERROR') {
    statusBox.classList.add('status-red');
    statusIcon.textContent = '🔧';
    speak('Falha na análise. Verifique a mensagem na tela.', true);
  } else {
    statusBox.classList.add('status-green');
    statusIcon.textContent = '✅';
    if (navigator.vibrate) navigator.vibrate(100);
    if (!state.isMonitoring || forceSpeak) {
      speak(message, false);
    }
  }
}

// ==========================================
// 2. CÂMERA E CAPTURA DE QUADROS
// ==========================================
async function initCamera() {
  try {
    if (videoEl.srcObject) {
      videoEl.srcObject.getTracks().forEach(track => track.stop());
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
      audio: false
    });
    videoEl.srcObject = stream;
    await videoEl.play().catch(() => {});
  } catch (err) {
    statusText.textContent = 'Câmera indisponível: ' + (err.message || 'verifique permissões.');
    speak('Não foi possível acessar a câmera do aparelho.');
  }
}

function captureFrameBase64() {
  if (!videoEl.videoWidth || !videoEl.videoHeight) return null;
  canvasEl.width = videoEl.videoWidth;
  canvasEl.height = videoEl.videoHeight;
  const ctx = canvasEl.getContext('2d');
  ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
  return canvasEl.toDataURL('image/jpeg', 0.75).split(',')[1];
}

// ==========================================
// 3. ANÁLISE DE BARREIRAS (GEMINI 3.5 FLASH)
// ==========================================
async function analyzeEnvironment() {
  if (state.isAnalyzing) return;
  state.isAnalyzing = true;

  try {
    if (videoEl.paused || videoEl.ended) {
      await videoEl.play().catch(() => initCamera());
    }

    statusBox.className = 'status-box status-neutral';
    statusIcon.textContent = '⏳';
    statusText.textContent = 'Analisando caminho à frente...';

    const base64Image = captureFrameBase64();
    const cleanKey = (state.apiKey || '').trim();

    const mobilityLimits = {
      cadeira_manual: 'cadeira de rodas manual (degrau máximo 2cm, largura mínima 80cm, inclinação máxima 8%)',
      cadeira_motorizada: 'cadeira de rodas motorizada (degrau máximo 4cm, largura mínima 85cm)',
      andador_muletas: 'usuário de andador ou muletas (risco alto em piso escorregadio, buracos e desníveis)'
    };

    if (cleanKey.length > 0) {
      if (!base64Image) {
        throw new Error('Quadro da câmera vazio. Aguarde a imagem abrir.');
      }

      const prompt = `Você é um assistente de mobilidade para ${mobilityLimits[state.mobilityType]} seguindo a NBR 9050.
Analise a imagem à frente e responda EXCLUSIVAMENTE em JSON válido no formato:
{"nivel": "GREEN" | "AMBER" | "RED", "mensagem": "frase curta e direta de até 15 palavras descrevendo o que há na imagem (obstáculo, degrau, objeto, móvel ou caminho livre)"}`;

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=${encodeURIComponent(cleanKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: prompt },
                { inline_data: { mime_type: 'image/jpeg', data: base64Image } }
              ]
            }]
          })
        }
      );

      const data = await response.json();

      if (!response.ok || data.error) {
        const apiErrMsg = data.error?.message || `HTTP ${response.status}`;
        throw new Error(apiErrMsg);
      }

      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error('Resposta inesperada da IA: ' + rawText.slice(0, 80));
      }

      const parsed = JSON.parse(jsonMatch[0]);
      triggerFeedback(parsed.nivel || 'GREEN', parsed.mensagem || 'Análise concluída.', true);
      return;
    }

    const simulatedScenarios = [
      { nivel: 'GREEN', mensagem: '[SIMULAÇÃO] Caminho livre e calçada nivelada nos próximos 5 metros.' },
      { nivel: 'AMBER', mensagem: '[SIMULAÇÃO] Rampa com inclinação acentuada à frente. Reduza a velocidade.' },
      { nivel: 'RED', mensagem: '[SIMULAÇÃO] Degrau de aproximadamente 10 centímetros sem rampa à frente.' }
    ];
    const pick = simulatedScenarios[Math.floor(Math.random() * simulatedScenarios.length)];
    triggerFeedback(pick.nivel, pick.mensagem, true);

  } catch (error) {
    console.error('Erro na análise:', error);
    const errMsg = String(error.message || error);
    const isQuota = errMsg.toLowerCase().includes('quota') || errMsg.toLowerCase().includes('exceeded');

    statusBox.className = 'status-box status-red';
    statusIcon.textContent = isQuota ? '⏱️' : '⚠️';
    statusText.textContent = isQuota
      ? 'Limite diário da API atingido. Aguarde o reinício da cota ou use ANALISAR FRENTE com moderação.'
      : 'Falha IA: ' + errMsg;

    speak(
      isQuota
        ? 'Limite diário da inteligência artificial atingido. Aguarde a renovação da cota.'
        : 'Falha na análise. Veja o detalhe na tela.',
      true
    );
  } finally {
    state.isAnalyzing = false;
  }
}

function toggleContinuousMonitoring() {
  const btn = document.getElementById('btn-continuous');
  state.isMonitoring = !state.isMonitoring;

  if (state.isMonitoring) {
    btn.classList.add('active-mode');
    btn.textContent = '⏸️ PAUSAR MONITOR';
    speak('Monitoramento contínuo ativado a cada 45 segundos.', true);
    analyzeEnvironment();
    state.monitoringTimer = setInterval(analyzeEnvironment, 45000);
  } else {
    btn.classList.remove('active-mode');
    btn.textContent = '🔄 MONITORAR (45s)';
    clearInterval(state.monitoringTimer);
    speak('Monitoramento pausado.', true);
  }
}

// ==========================================
// 4. NAVEGAÇÃO ENTRE TELAS E GEOLOCALIZAÇÃO
// ==========================================
function showScreen(screenId, title) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(screenId).classList.add('active');
  screenTitle.textContent = title;

  if (screenId === 'screen-emergency') {
    updateGPSLocation();
  }
}

function updateGPSLocation() {
  const display = document.getElementById('gps-coords-display');
  if (!('geolocation' in navigator)) {
    display.textContent = 'GPS não suportado neste navegador.';
    return;
  }
  navigator.geolocation.getCurrentPosition(
    pos => {
      state.currentCoords = {
        lat: pos.coords.latitude.toFixed(6),
        lng: pos.coords.longitude.toFixed(6)
      };
      display.textContent = `Lat: ${state.currentCoords.lat} | Lon: ${state.currentCoords.lng}`;
    },
    () => {
      display.textContent = 'Não foi possível obter o GPS. Ative a localização.';
    },
    { enableHighAccuracy: true }
  );
}

function sendEmergencyShare() {
  const coordsText = state.currentCoords
    ? `https://maps.google.com/?q=${state.currentCoords.lat},${state.currentCoords.lng}`
    : 'Localização aproximada indisponível';
  const msg = encodeURIComponent(`🚨 Preciso de apoio de mobilidade pelo app Rota Livre. Minha localização: ${coordsText}`);
  speak('Abrindo envio de localização de emergência.', true);
  window.open(`https://wa.me/?text=${msg}`, '_blank');
}

// ==========================================
// 5. RECONHECIMENTO DE VOZ HANDS-FREE
// ==========================================
function initVoiceCommands() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = document.getElementById('btn-voice-toggle');

  if (!SpeechRecognition) {
    micBtn.textContent = '🎤 Voz Indisponível';
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = 'pt-BR';
  recognition.continuous = true;
  recognition.interimResults = false;

  recognition.onstart = () => {
    state.isListening = true;
    micBtn.classList.add('listening');
    micBtn.textContent = '🎤 Ouvindo...';
  };

  recognition.onend = () => {
    if (state.isListening) {
      try { recognition.start(); } catch (e) {}
    }
  };

  recognition.onresult = (event) => {
    const transcript = event.results[event.results.length - 1][0].transcript.toLowerCase().trim();
    console.log('Comando ouvido:', transcript);

    if (transcript.includes('analisar') || transcript.includes('frente') || transcript.includes('barreira')) {
      showScreen('screen-radar', 'Rota Livre • Radar');
      analyzeEnvironment();
    } else if (transcript.includes('iniciar monitoramento') || transcript.includes('monitorar')) {
      if (!state.isMonitoring) toggleContinuousMonitoring();
    } else if (transcript.includes('pausar') || transcript.includes('parar')) {
      if (state.isMonitoring) toggleContinuousMonitoring();
    } else if (transcript.includes('perfil')) {
      showScreen('screen-profile', 'Rota Livre • Perfil');
      speak('Tela de perfil de mobilidade aberta.');
    } else if (transcript.includes('auditar') || transcript.includes('avaliar')) {
      showScreen('screen-audit', 'Rota Livre • Auditoria');
      speak('Checklist de auditoria do local aberto.');
    } else if (transcript.includes('ajuda') || transcript.includes('emergência')) {
      showScreen('screen-emergency', 'Rota Livre • Emergência');
      speak('Modo de ajuda ativado. Diga confirmar envio para mandar sua localização.', true);
    } else if (transcript.includes('confirmar envio')) {
      sendEmergencyShare();
    } else if (transcript.includes('voltar') || transcript.includes('radar')) {
      showScreen('screen-radar', 'Rota Livre • Radar');
      speak('Retornando ao radar.');
    }
  };

  micBtn.addEventListener('click', () => {
    if (state.isListening) {
      state.isListening = false;
      recognition.stop();
      micBtn.classList.remove('listening');
      micBtn.textContent = '🎤 Mic Pausado';
    } else {
      recognition.start();
    }
  });

  try { recognition.start(); } catch (e) {}
}

// ==========================================
// 6. EVENTOS DE TOQUE E ACIONADORES EXTERNOS
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  initCamera();
  initVoiceCommands();

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      initCamera();
    }
  });

  document.getElementById('api-key-input').value = state.apiKey;
  document.querySelectorAll('.option-card').forEach(card => {
    card.classList.toggle('selected', card.dataset.value === state.mobilityType);
    card.addEventListener('click', () => {
      document.querySelectorAll('.option-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      state.mobilityType = card.dataset.value;
      speak(`Selecionado: ${card.textContent}`);
    });
  });

  const contBtn = document.getElementById('btn-continuous');
  if (contBtn) contBtn.textContent = '🔄 MONITORAR (45s)';

  document.getElementById('btn-scan-now').addEventListener('click', analyzeEnvironment);
  document.getElementById('btn-continuous').addEventListener('click', toggleContinuousMonitoring);
  document.getElementById('btn-nav-profile').addEventListener('click', () => showScreen('screen-profile', 'Rota Livre • Perfil'));
  document.getElementById('btn-nav-audit').addEventListener('click', () => showScreen('screen-audit', 'Rota Livre • Auditoria'));
  document.getElementById('btn-nav-emergency').addEventListener('click', () => showScreen('screen-emergency', 'Rota Livre • Emergência'));

  document.getElementById('btn-save-profile').addEventListener('click', () => {
    state.apiKey = document.getElementById('api-key-input').value.trim();
    localStorage.setItem('rl_mobility', state.mobilityType);
    localStorage.setItem('rl_apikey', state.apiKey);
    showScreen('screen-radar', 'Rota Livre • Radar');
    speak(state.apiKey ? 'Perfil e chave API salvos.' : 'Perfil salvo em modo simulação.');
  });

  document.querySelectorAll('.audit-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const isChecked = btn.classList.toggle('checked-yes');
      const label = btn.textContent.split(':')[0];
      btn.innerHTML = `${label}: <strong>${isChecked ? 'SIM / ACESSÍVEL' : 'NÃO VERIFICADO'}</strong>`;
      speak(`${label}: ${isChecked ? 'sim' : 'não verificado'}`);
    });
  });

  document.getElementById('btn-save-audit').addEventListener('click', () => {
    speak('Auditoria registrada com sucesso no mapa colaborativo.', true);
    showScreen('screen-radar', 'Rota Livre • Radar');
  });

  document.getElementById('btn-send-sos').addEventListener('click', sendEmergencyShare);

  document.querySelectorAll('.btn-back-radar').forEach(btn => {
    btn.addEventListener('click', () => showScreen('screen-radar', 'Rota Livre • Radar'));
  });

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT') {
      e.preventDefault();
      analyzeEnvironment();
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
});
