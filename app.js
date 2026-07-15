// Electron and file system detection
let isElectron = false;
let fs = null;
let path = null;
let userDataPath = '';

try {
  if (typeof window !== 'undefined' && window.require) {
    fs = window.require('fs');
    path = window.require('path');
    const { remote } = window.require('electron');
    const app = remote ? remote.app : null;
    if (fs && path) {
      isElectron = true;
      const baseDir = app ? app.getPath('userData') : (
        process.env.APPDATA || 
        (process.platform === 'darwin' ? process.env.HOME + '/Library/Application Support' : process.env.HOME + '/.config')
      );
      userDataPath = path.join(baseDir, 'NoteControl');
      if (!fs.existsSync(userDataPath)) {
        fs.mkdirSync(userDataPath, { recursive: true });
      }
    }
  }
} catch (e) {
  console.log("Navegador ou segurança do Electron bloqueou require(). Usando localStorage.", e);
}

// Storage helpers
const Storage = {
  read(key, defaultValue) {
    if (isElectron) {
      const filePath = path.join(userDataPath, `${key}.json`);
      try {
        if (fs.existsSync(filePath)) {
          return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        }
      } catch (e) {
        console.error("Erro ao ler arquivo:", filePath, e);
      }
      return defaultValue;
    } else {
      const val = localStorage.getItem(`notecontrol_${key}`);
      return val ? JSON.parse(val) : defaultValue;
    }
  },
  write(key, value) {
    if (isElectron) {
      const filePath = path.join(userDataPath, `${key}.json`);
      try {
        fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
        return;
      } catch (e) {
        console.error("Erro ao escrever arquivo:", filePath, e);
      }
    }
    localStorage.setItem(`notecontrol_${key}`, JSON.stringify(value));
  }
};

// Web Audio API Beeps for Scanner Feedback
const AudioSynth = {
  ctx: null,
  init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
  },
  playSuccess() {
    try {
      this.init();
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1000, this.ctx.currentTime); // 1kHz agudo
      gain.gain.setValueAtTime(0.12, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.12);
      
      osc.start();
      osc.stop(this.ctx.currentTime + 0.12);
    } catch (e) {
      console.warn("Audio Context bloqueado ou indisponível.", e);
    }
  },
  playError() {
    try {
      this.init();
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(160, this.ctx.currentTime); // 160Hz grave
      gain.gain.setValueAtTime(0.2, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.4);
      
      osc.start();
      osc.stop(this.ctx.currentTime + 0.4);
    } catch (e) {
      console.warn("Audio Context bloqueado ou indisponível.", e);
    }
  }
};

// Current State
let state = {
  partners: [],
  packs: [],
  activeConference: null,
  pastConferences: [],
  auditLogs: [],
  desktopPositions: {},
  customFolders: [],
  settings: {
    operatorName: "Operador CD",
    theme: "dark"
  }
};

// Load initial database
function initDatabase() {
  state.partners = Storage.read('partners', []) || [];
  state.packs = Storage.read('packs', []) || [];
  state.activeConference = Storage.read('activeConference', null);
  state.pastConferences = Storage.read('pastConferences', []) || [];
  state.auditLogs = Storage.read('auditLogs', []) || [];
  state.desktopPositions = Storage.read('desktopPositions', {}) || {};
  state.customFolders = Storage.read('customFolders', []) || [];
  state.settings = Storage.read('settings', null) || {
    operatorName: "Operador CD",
    theme: "dark"
  };

  const demoLoaded = Storage.read('demo_loaded', false);

  // Ensure arrays are arrays
  if (!Array.isArray(state.partners)) state.partners = [];
  if (!Array.isArray(state.packs)) state.packs = [];
  if (!Array.isArray(state.pastConferences)) state.pastConferences = [];
  if (!Array.isArray(state.auditLogs)) state.auditLogs = [];
  if (!Array.isArray(state.customFolders)) state.customFolders = [];
  if (typeof state.desktopPositions !== 'object' || state.desktopPositions === null) state.desktopPositions = {};

  // Ensure all packs and invoices are properly initialized to avoid TypeError crashes
  state.packs.forEach(p => {
    if (!p.invoices) p.invoices = [];
    p.invoices.forEach(inv => {
      if (!inv.timeline) inv.timeline = [];
    });
  });

  // Autocarga Demonstrativa ONLY on very first run
  if (!demoLoaded && state.partners.length === 0 && state.packs.length === 0) {
    loadDemoData();
    Storage.write('demo_loaded', true);
  } else {
    // Ensure all partners are strictly Transportadoras
    state.partners.forEach(p => {
      p.type = "Transportadora";
    });
    saveAll();
  }
  
  applyTheme();
}

function saveAll() {
  Storage.write('partners', state.partners);
  Storage.write('packs', state.packs);
  Storage.write('activeConference', state.activeConference);
  Storage.write('pastConferences', state.pastConferences);
  Storage.write('auditLogs', state.auditLogs);
  Storage.write('desktopPositions', state.desktopPositions);
  Storage.write('customFolders', state.customFolders);
  Storage.write('settings', state.settings);
}

// Generate unique IDs
function generateId() {
  return '_' + Math.random().toString(36).substr(2, 9);
}

// Format Brazilian Date
function formatDateBR(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

// Log Auditor helper
function logAction(action, details) {
  const log = {
    id: generateId(),
    timestamp: new Date().toISOString(),
    user: state.settings.operatorName || "Operador CD",
    action: action,
    details: details
  };
  state.auditLogs.unshift(log);
  saveAll();
}

// Check Invoice Duplicity
function checkInvoiceDuplicity(number, partnerId, currentPackId) {
  let local = false;
  let externalCode = null;
  let externalArrival = null;
  
  state.packs.forEach(p => {
    if (!p.invoices) p.invoices = [];
    p.invoices.forEach(inv => {
      if (inv.number === number && inv.partnerId === partnerId) {
        if (p.id === currentPackId) {
          local = true;
        } else {
          externalCode = p.code;
          externalArrival = p.arrivalDate;
        }
      }
    });
  });
  
  return { local, externalCode, externalArrival };
}

// Autocarga Demonstrativa
function loadDemoData() {
  const now = new Date();
  const formatYMD = (d) => d.toISOString().split('T')[0];

  const d1 = new Date(); d1.setDate(now.getDate() - 5);
  const d2 = new Date(); d2.setDate(now.getDate() - 2);
  const d3 = new Date(); d3.setDate(now.getDate() + 5);

  state.partners = [
    { id: "part_1", name: "Alfa Transportes", type: "Transportadora", status: "Ativo", notes: "Parceiro logístico prioritário." },
    { id: "part_2", name: "Beta Logística", type: "Transportadora", status: "Ativo", notes: "Frota terceirizada, conferir faturas com atenção." },
    { id: "part_3", name: "Gamma Entregas", type: "Transportadora", status: "Ativo", notes: "Distribuidora regional rápido." },
    { id: "part_4", name: "Meta Logística CD", type: "Transportadora", status: "Inativo", notes: "Operação suspensa para auditoria." }
  ];

  // Packs de demonstração
  state.packs = [
    {
      id: "pack_1",
      code: "LOTE-2026-001",
      departureDate: formatYMD(d1),
      arrivalDate: formatYMD(d2),
      celebrated: false,
      invoices: [
        {
          id: "inv_1",
          number: "10550",
          type: "CTE",
          partnerId: "part_1",
          dueDate: formatYMD(d3),
          status: "Lançado",
          timeline: [
            { timestamp: new Date().toISOString(), action: "Criada no Lote", user: "Sistema" },
            { timestamp: new Date().toISOString(), action: "Lançada no ERP", user: "Sistema" }
          ]
        },
        {
          id: "inv_2",
          number: "20880",
          type: "NFS",
          partnerId: "part_3",
          dueDate: "2026-07-10",
          status: "Divergência",
          discrepancy: { reason: "Valor divergente", notes: "Valor do XML difere do físico" },
          timeline: [
            { timestamp: new Date().toISOString(), action: "Criada no Lote", user: "Sistema" },
            { timestamp: new Date().toISOString(), action: "Divergência Apontada: Valor divergente", user: "Sistema" }
          ]
        },
        {
          id: "inv_3",
          number: "10551",
          type: "CTE",
          partnerId: "part_2",
          dueDate: "2026-07-12",
          status: "Não Lançado",
          timeline: [
            { timestamp: new Date().toISOString(), action: "Criada no Lote", user: "Sistema" }
          ]
        }
      ]
    }
  ];

  state.pastConferences = [
    {
      id: "conf_past_1",
      type: "CTE",
      inspector: "Marcos Silva",
      arrivalDate: formatYMD(d2),
      arrivalTime: "09:45",
      finishedAt: new Date().toISOString(),
      expectedInvoices: [
        { number: "10550", partnerName: "Alfa Transportes", status: "Lançado", timeline: [{ timestamp: new Date().toISOString(), action: "Recebido no CD", user: "Marcos" }] },
        { number: "10551", partnerName: "Beta Logística", status: "Não Recebido", timeline: [{ timestamp: new Date().toISOString(), action: "Não entregue fisicamente", user: "Marcos" }] }
      ]
    }
  ];

  state.auditLogs = [
    { id: generateId(), timestamp: new Date().toISOString(), user: "Sistema", action: "Autocarga Demonstrativa", details: "Banco de dados inicial populado com sucesso." }
  ];

  state.desktopPositions = {
    "lote_pack_1": { left: "40px", top: "40px" },
    "file_inv_3_pack_1": { left: "160px", top: "40px" },
    "file_inv_2_pack_1": { left: "280px", top: "40px" }
  };

  state.customFolders = [];

  state.settings = {
    operatorName: "Operador CD",
    theme: "dark"
  };

  saveAll();
}

// Toast Notifications helper
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  let icon = '';
  if (type === 'success') {
    icon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
  } else if (type === 'danger') {
    icon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
  } else if (type === 'warning') {
    icon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
  } else {
    icon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
  }

  toast.innerHTML = `${icon}<span>${message}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('fade-out');
    toast.addEventListener('animationend', () => {
      toast.remove();
    });
  }, 3500);
}

// Modals Handling
function openModal(modalId) {
  const overlay = document.getElementById(modalId);
  if (overlay) {
    overlay.classList.add('active');
  }
}

function closeActiveModal() {
  const activeOverlay = document.querySelector('.modal-overlay.active');
  if (activeOverlay) {
    activeOverlay.classList.remove('active');
  }
}

// Active theme application
function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.settings.theme);
  const sunIcon = document.querySelector('.sun-icon');
  const moonIcon = document.querySelector('.moon-icon');
  
  if (state.settings.theme === 'light') {
    sunIcon.style.display = 'block';
    moonIcon.style.display = 'none';
  } else {
    sunIcon.style.display = 'none';
    moonIcon.style.display = 'block';
  }
}

// Calculate days difference from current local date (2026-07-15)
function getDaysDiffFromToday(dueDateStr) {
  const today = new Date('2026-07-15T00:00:00');
  const due = new Date(dueDateStr + 'T00:00:00');
  today.setHours(0,0,0,0);
  due.setHours(0,0,0,0);
  const diffMs = due - today;
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

// Navigation Sidebar events
document.querySelectorAll('.sidebar-menu-item').forEach(item => {
  item.addEventListener('click', (e) => {
    e.preventDefault();
    const target = item.getAttribute('data-target');
    switchView(target);
  });
});

function switchView(viewName) {
  document.querySelectorAll('.sidebar-menu-item').forEach(item => {
    if (item.getAttribute('data-target') === viewName || (viewName === 'pack-detail' && item.getAttribute('data-target') === 'packs')) {
      item.classList.add('active');
    } else {
      item.classList.remove('active');
    }
  });

  document.querySelectorAll('.view-section').forEach(section => {
    if (section.id === `view-${viewName}`) {
      section.classList.add('active');
    } else {
      section.classList.remove('active');
    }
  });

  const titles = {
    'desktop': 'Área de Trabalho (Mesa do CD)',
    'dashboard': 'Dashboard e Analytics',
    'packs': 'Controle de Lotes (Área de Trabalho)',
    'pack-detail': 'Gestão das Faturas do Lote',
    'partners': 'Gestão de Transportadoras',
    'history': 'Histórico de Conferências Passadas',
    'logs': 'Logs de Auditoria do Sistema',
    'settings': 'Configurações e Atalhos'
  };
  document.getElementById('current-view-title').textContent = titles[viewName] || 'NoteControl';

  if (viewName === 'desktop') loadDesktop();
  if (viewName === 'dashboard') loadDashboard();
  if (viewName === 'partners') loadPartners();
  if (viewName === 'packs') loadPacks();
  if (viewName === 'history') loadHistory();
  if (viewName === 'logs') loadLogs();
  if (viewName === 'settings') loadSettings();
}

// ----------------------------------------------------
// 0. WINDOWS-STYLE DESKTOP (ÁREA DE TRABALHO)
// ----------------------------------------------------
let desktopContextTarget = null; // { type: 'file'|'folder'|'lote', id, packId, invoiceId, partnerId }

function loadDesktop() {
  const desktopArea = document.getElementById('desktop-area');
  desktopArea.innerHTML = '';

  const desktopItems = [];

  // 1. Incomplete Lotes (Packs) as Shortcuts
  state.packs.forEach(p => {
    const m = getPackAggregatedMetrics(p);
    if (m.launched < m.total || m.total === 0) {
      desktopItems.push({
        id: `lote_${p.id}`,
        type: 'lote',
        label: p.code,
        packId: p.id,
        progress: m.launchedRate,
        desc: `${m.total} faturas`
      });
    }
  });

  // 2. Custom Folders (User Folders)
  if (!state.customFolders) state.customFolders = [];
  state.customFolders.forEach(cf => {
    let invCount = 0;
    state.packs.forEach(p => {
      p.invoices.forEach(inv => {
        if (inv.folderId === cf.id && inv.status !== 'Lançado') {
          invCount++;
        }
      });
    });
    desktopItems.push({
      id: cf.id,
      type: 'folder',
      label: cf.name,
      desc: `${invCount} faturas`
    });
  });

  // 3. Auto Transportadora Folders and Unassigned Invoices
  // Group all unlaunched invoices by Transportadora
  const partnerInvoices = {};
  state.partners.forEach(pt => {
    partnerInvoices[pt.id] = [];
  });
  
  state.packs.forEach(p => {
    p.invoices.forEach(inv => {
      if (inv.status !== 'Lançado') {
        const pId = inv.partnerId;
        if (!partnerInvoices[pId]) {
          partnerInvoices[pId] = [];
        }
        partnerInvoices[pId].push({ invoice: inv, pack: p });
      }
    });
  });

  Object.keys(partnerInvoices).forEach(partnerId => {
    const allItems = partnerInvoices[partnerId];
    if (allItems.length === 0) return;

    // Filter items based on folder association
    const inCustomFolderItems = allItems.filter(item => {
      return item.invoice.folderId && item.invoice.folderId.startsWith('folder_user_');
    });

    const assignedAutoItems = allItems.filter(item => {
      return item.invoice.folderId === `folder_auto_${partnerId}`;
    });

    const unassignedItems = allItems.filter(item => {
      return !item.invoice.folderId;
    });

    const partner = state.partners.find(p => p.id === partnerId);
    const partnerName = partner ? partner.name : 'Transportadora Desconhecida';

    const totalAutoFolderItems = assignedAutoItems.length + unassignedItems.length;

    if (assignedAutoItems.length > 0 || unassignedItems.length > 1) {
      // Render as auto folder
      desktopItems.push({
        id: `folder_auto_${partnerId}`,
        type: 'folder',
        label: `Pasta ${partnerName}`,
        partnerId: partnerId,
        desc: `${totalAutoFolderItems} faturas`
      });
    } else if (unassignedItems.length === 1 && assignedAutoItems.length === 0) {
      // Render as a single file icon
      const singleItem = unassignedItems[0];
      desktopItems.push({
        id: `file_${singleItem.invoice.id}_${singleItem.pack.id}`,
        type: 'file',
        label: `FAT ${singleItem.invoice.number}`,
        packId: singleItem.pack.id,
        invoiceId: singleItem.invoice.id,
        docType: singleItem.invoice.type
      });
    }
  });

  // Render icons inside Desktop Area
  desktopItems.forEach((item, index) => {
    const iconDiv = document.createElement('div');
    iconDiv.className = 'desktop-icon';
    iconDiv.id = item.id;
    
    // Set position from state or calculate automatic grid pos
    let pos = state.desktopPositions[item.id];
    if (!pos) {
      const cols = Math.floor((desktopArea.clientWidth - 40) / 120);
      const c = index % (cols || 6);
      const r = Math.floor(index / (cols || 6));
      pos = {
        left: `${c * 120 + 20}px`,
        top: `${r * 120 + 20}px`
      };
      state.desktopPositions[item.id] = pos;
    }
    
    iconDiv.style.left = pos.left;
    iconDiv.style.top = pos.top;

    let svgIcon = '';
    if (item.type === 'lote') {
      svgIcon = `
        <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2" style="filter: drop-shadow(0 2px 5px rgba(99,102,241,0.3));">
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
          <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
          <line x1="12" y1="22.08" x2="12" y2="12"/>
        </svg>
      `;
    } else if (item.type === 'folder') {
      svgIcon = `
        <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2" style="filter: drop-shadow(0 2px 5px rgba(245,158,11,0.3));">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
        </svg>
      `;
    } else if (item.type === 'file') {
      const strokeColor = item.docType === 'CTE' ? '#06b6d4' : '#a855f7';
      const glowColor = item.docType === 'CTE' ? 'rgba(6,182,212,0.3)' : 'rgba(168,85,247,0.3)';
      svgIcon = `
        <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="2" style="filter: drop-shadow(0 2px 5px ${glowColor});">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="16" y1="13" x2="8" y2="13"/>
          <line x1="16" y1="17" x2="8" y2="17"/>
        </svg>
      `;
    }

    iconDiv.innerHTML = `
      <div class="no-drag" style="display:flex; flex-direction:column; align-items:center; gap:0.25rem; width:100%;">
        ${svgIcon}
        <span class="desktop-icon-label" title="${item.label}">${item.label}</span>
        ${item.type === 'lote' ? `
          <div class="desktop-icon-mini-progress">
            <div class="desktop-icon-mini-progress-bar" style="width: ${item.progress}%;"></div>
          </div>
        ` : ''}
        ${item.type === 'folder' ? `
          <span style="font-size:0.65rem; color:rgba(255,255,255,0.7); text-shadow: 0 1px 2px #000;">${item.desc}</span>
        ` : ''}
      </div>
    `;

    iconDiv.addEventListener('dblclick', () => {
      openDesktopItem(item);
    });

    iconDiv.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    iconDiv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showDesktopContextMenu(e, item);
    });

    makeDesktopIconDraggable(iconDiv, item.id);
    desktopArea.appendChild(iconDiv);
  });
}

// Drag overlap detection to put elements inside folders
function checkIconOverlapAndDrop(draggedEl, draggedId) {
  if (!draggedId.startsWith('file_')) return;
  
  const folderEls = document.querySelectorAll('.desktop-icon');
  const draggedRect = draggedEl.getBoundingClientRect();
  const draggedCenterX = draggedRect.left + draggedRect.width / 2;
  const draggedCenterY = draggedRect.top + draggedRect.height / 2;
  
  let targetFolderId = null;
  
  for (let folderEl of folderEls) {
    if (folderEl.id === draggedId) continue;
    if (folderEl.id.startsWith('folder_') || folderEl.id.startsWith('folder_auto_')) {
      const folderRect = folderEl.getBoundingClientRect();
      if (draggedCenterX >= folderRect.left && draggedCenterX <= folderRect.right &&
          draggedCenterY >= folderRect.top && draggedCenterY <= folderRect.bottom) {
        targetFolderId = folderEl.id;
        break;
      }
    }
  }
  
  if (targetFolderId) {
    const parts = draggedId.split('_');
    const invoiceId = parts[1];
    const packId = parts[2];
    
    const pack = state.packs.find(p => p.id === packId);
    if (pack) {
      const inv = pack.invoices.find(i => i.id === invoiceId);
      if (inv) {
        inv.folderId = targetFolderId;
        saveAll();
        showToast(`Fatura ${inv.number} movida para a pasta!`, "success");
        AudioSynth.playSuccess();
        loadDesktop();
      }
    }
  }
}

// Drag & drop handlers
function makeDesktopIconDraggable(el, id) {
  let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
  el.onmousedown = dragMouseDown;
  
  function dragMouseDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    pos3 = e.clientX;
    pos4 = e.clientY;
    document.onmouseup = closeDragElement;
    document.onmousemove = elementDrag;
  }
  
  function elementDrag(e) {
    e.preventDefault();
    pos1 = pos3 - e.clientX;
    pos2 = pos4 - e.clientY;
    pos3 = e.clientX;
    pos4 = e.clientY;
    
    let newTop = el.offsetTop - pos2;
    let newLeft = el.offsetLeft - pos1;
    
    const area = document.getElementById('desktop-area');
    if (!area) return;
    const boundary = area.getBoundingClientRect();
    const iconWidth = el.offsetWidth || 100;
    const iconHeight = el.offsetHeight || 100;
    
    if (newTop < 10) newTop = 10;
    if (newLeft < 10) newLeft = 10;
    if (newTop > boundary.height - iconHeight - 10) newTop = boundary.height - iconHeight - 10;
    if (newLeft > boundary.width - iconWidth - 10) newLeft = boundary.width - iconWidth - 10;
    
    el.style.top = `${newTop}px`;
    el.style.left = `${newLeft}px`;
  }
  
  function closeDragElement() {
    document.onmouseup = null;
    document.onmousemove = null;
    
    state.desktopPositions[id] = {
      left: el.style.left,
      top: el.style.top
    };
    
    checkIconOverlapAndDrop(el, id);
    saveAll();
  }
}

// Open actions for icons
function openDesktopItem(item) {
  if (item.type === 'lote') {
    openPackDetail(item.packId);
  } else if (item.type === 'folder') {
    openFolderExplorer(item.id);
  } else if (item.type === 'file') {
    navigateToInvoiceAndHighlight(item.packId, item.invoiceId);
  }
}

// File Explorer modal logic
function openFolderExplorer(folderId) {
  let title = "Explorador de Arquivos";
  
  if (folderId.startsWith('folder_user_')) {
    const userFolder = state.customFolders.find(f => f.id === folderId);
    if (userFolder) {
      title = `Pasta - ${userFolder.name}`;
    }
  } else if (folderId.startsWith('folder_auto_')) {
    const partnerId = folderId.replace('folder_auto_', '');
    const partner = state.partners.find(p => p.id === partnerId);
    if (partner) {
      title = `Pasta - ${partner.name}`;
    }
  }

  const modalTitle = document.getElementById('explorer-modal-title');
  modalTitle.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
    ${title}
  `;

  renderExplorerFiles(folderId);
  openModal('modal-explorer');
}

function renderExplorerFiles(folderId) {
  const gridContainer = document.getElementById('explorer-grid-container');
  gridContainer.innerHTML = '';

  const files = [];

  if (folderId.startsWith('folder_user_')) {
    state.packs.forEach(p => {
      p.invoices.forEach(inv => {
        if (inv.folderId === folderId && inv.status !== 'Lançado') {
          files.push({ invoice: inv, pack: p });
        }
      });
    });
  } else if (folderId.startsWith('folder_auto_')) {
    const partnerId = folderId.replace('folder_auto_', '');
    state.packs.forEach(p => {
      p.invoices.forEach(inv => {
        if (inv.partnerId === partnerId && inv.status !== 'Lançado') {
          if (inv.folderId === folderId || !inv.folderId) {
            const inUserFolder = inv.folderId && inv.folderId.startsWith('folder_user_');
            if (!inUserFolder) {
              files.push({ invoice: inv, pack: p });
            }
          }
        }
      });
    });
  }

  if (files.length === 0) {
    gridContainer.innerHTML = `<div style="grid-column: span 4; text-align:center; color:var(--text-muted); padding: 2rem 0;">Nenhuma fatura pendente nesta pasta.</div>`;
    closeActiveModal();
    return;
  }

  files.forEach(item => {
    const fileDiv = document.createElement('div');
    fileDiv.className = 'explorer-file-icon';
    
    const strokeColor = item.invoice.type === 'CTE' ? '#06b6d4' : '#a855f7';
    fileDiv.innerHTML = `
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="2">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
        <polyline points="14 2 14 8 20 8"/>
      </svg>
      <span class="explorer-file-label">FAT ${item.invoice.number}</span>
      <span class="badge ${item.invoice.type === 'CTE' ? 'badge-info' : 'badge-purple'}" style="font-size:0.55rem; padding: 0.1rem 0.3rem;">${item.invoice.type}</span>
    `;

    fileDiv.addEventListener('dblclick', () => {
      closeActiveModal();
      navigateToInvoiceAndHighlight(item.pack.id, item.invoice.id);
    });

    fileDiv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      
      const fileItem = {
        id: `file_${item.invoice.id}_${item.pack.id}`,
        type: 'file',
        packId: item.pack.id,
        invoiceId: item.invoice.id,
        folderId: folderId
      };
      showDesktopContextMenu(e, fileItem, true);
    });

    gridContainer.appendChild(fileDiv);
  });
}

// Right Click menu on Desktop elements
function showDesktopContextMenu(e, item, isInsideExplorer = false) {
  desktopContextTarget = { ...item, isInsideExplorer };
  
  const menu = document.getElementById('desktop-context-menu');
  const launchItem = document.getElementById('desktop-ctx-launch');
  const moveOutItem = document.getElementById('desktop-ctx-movetodesktop');
  const deleteFolderItem = document.getElementById('desktop-ctx-deletefolder');
  
  // Conditionally render options
  launchItem.style.display = item.type === 'file' ? 'flex' : 'none';
  moveOutItem.style.display = (item.type === 'file' && (item.folderId || isInsideExplorer)) ? 'flex' : 'none';
  deleteFolderItem.style.display = (item.type === 'folder' && item.id.startsWith('folder_user_')) ? 'flex' : 'none';
  
  menu.style.display = 'block';
  menu.style.left = `${e.pageX}px`;
  menu.style.top = `${e.pageY}px`;

  const closeMenu = () => {
    menu.style.display = 'none';
    document.removeEventListener('click', closeMenu);
    document.removeEventListener('scroll', closeMenu);
  };
  
  setTimeout(() => {
    document.addEventListener('click', closeMenu);
    document.addEventListener('scroll', closeMenu);
  }, 50);
}

// Background Empty click triggers custom Nova Pasta
const desktopArea = document.getElementById('desktop-area');
if (desktopArea) {
  desktopArea.addEventListener('contextmenu', (e) => {
    if (e.target === desktopArea) {
      e.preventDefault();
      showDesktopBgContextMenu(e);
    }
  });
}

function showDesktopBgContextMenu(e) {
  const menu = document.getElementById('desktop-bg-context-menu');
  menu.style.display = 'block';
  menu.style.left = `${e.pageX}px`;
  menu.style.top = `${e.pageY}px`;
  
  const closeMenu = () => {
    menu.style.display = 'none';
    document.removeEventListener('click', closeMenu);
  };
  
  setTimeout(() => {
    document.addEventListener('click', closeMenu);
  }, 50);
}

document.getElementById('desktop-bg-ctx-newfolder').addEventListener('click', () => {
  const name = prompt("Digite o nome da nova pasta:", "Nova Pasta");
  if (name && name.trim()) {
    const newFolder = {
      id: 'folder_user_' + generateId(),
      name: name.trim()
    };
    if (!state.customFolders) state.customFolders = [];
    state.customFolders.push(newFolder);
    logAction("Criar Pasta", `Nova pasta "${newFolder.name}" criada na Área de Trabalho.`);
    showToast(`Pasta "${newFolder.name}" criada!`, "success");
    saveAll();
    loadDesktop();
  }
});

// Desktop Context Menu triggers
document.getElementById('desktop-ctx-open').addEventListener('click', () => {
  if (desktopContextTarget) {
    if (desktopContextTarget.isInsideExplorer) {
      closeActiveModal();
    }
    openDesktopItem(desktopContextTarget);
  }
});

document.getElementById('desktop-ctx-launch').addEventListener('click', () => {
  if (desktopContextTarget && desktopContextTarget.type === 'file') {
    const pack = state.packs.find(p => p.id === desktopContextTarget.packId);
    if (!pack) return;
    const inv = pack.invoices.find(i => i.id === desktopContextTarget.invoiceId);
    if (!inv) return;

    inv.status = 'Lançado';
    inv.timeline.push({
      timestamp: new Date().toISOString(),
      action: "Lançamento no ERP confirmado a partir da Área de Trabalho",
      user: state.settings.operatorName
    });
    
    logAction("Lançar ERP (Desktop)", `Fatura ${inv.number} marcada como lançada via Área de Trabalho.`);
    showToast(`Fatura ${inv.number} lançada com sucesso!`, "success");
    AudioSynth.playSuccess();

    saveAll();
    loadDesktop();
    
    if (desktopContextTarget.isInsideExplorer) {
      renderExplorerFiles(desktopContextTarget.folderId);
    }

    if (activePackId === pack.id) {
      loadPackDetail();
    }
    
    checkPackCompletionCelebration(pack);
  }
});

document.getElementById('desktop-ctx-movetodesktop').addEventListener('click', () => {
  if (desktopContextTarget && desktopContextTarget.type === 'file') {
    const pack = state.packs.find(p => p.id === desktopContextTarget.packId);
    if (!pack) return;
    const inv = pack.invoices.find(i => i.id === desktopContextTarget.invoiceId);
    if (inv) {
      inv.folderId = null;
      saveAll();
      showToast(`Fatura ${inv.number} movida para a Área de Trabalho!`, "success");
      AudioSynth.playSuccess();
      loadDesktop();
      if (desktopContextTarget.isInsideExplorer) {
        renderExplorerFiles(desktopContextTarget.folderId);
      }
    }
  }
});

document.getElementById('desktop-ctx-deletefolder').addEventListener('click', () => {
  if (desktopContextTarget && desktopContextTarget.type === 'folder') {
    if (confirm(`Tem certeza de que deseja excluir a pasta "${desktopContextTarget.label}"? As faturas nela contidas retornarão à Área de Trabalho.`)) {
      state.packs.forEach(p => {
        p.invoices.forEach(inv => {
          if (inv.folderId === desktopContextTarget.id) {
            inv.folderId = null;
          }
        });
      });
      state.customFolders = state.customFolders.filter(f => f.id !== desktopContextTarget.id);
      
      logAction("Excluir Pasta", `Pasta "${desktopContextTarget.label}" excluída.`);
      showToast("Pasta excluída!", "success");
      saveAll();
      loadDesktop();
    }
  }
});

// Navigate directly to invoice row inside lote detail, highlighting it
function navigateToInvoiceAndHighlight(packId, invoiceId) {
  openPackDetail(packId);
  setTimeout(() => {
    const row = document.getElementById(`invoice-row-${invoiceId}`);
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.classList.add('highlight-flash');
      setTimeout(() => {
        row.classList.remove('highlight-flash');
      }, 2100);
    }
  }, 350);
}

// ----------------------------------------------------
// 1. GESTÃO DE PARCEIROS (CRUD & METRICS)
// ----------------------------------------------------
function calculatePartnerMetrics(partnerId) {
  let totalInvoices = 0;
  let successfulInvoices = 0;
  let totalDivergences = 0;

  state.packs.forEach(p => {
    p.invoices.forEach(inv => {
      if (inv.partnerId === partnerId) {
        totalInvoices++;
        if (inv.status === 'Lançado') {
          successfulInvoices++;
        } else if (inv.status === 'Divergência') {
          totalDivergences++;
        }
      }
    });
  });

  const partnerObj = state.partners.find(p => p.id === partnerId);
  if (partnerObj) {
    state.pastConferences.forEach(conf => {
      conf.expectedInvoices.forEach(inv => {
        if (inv.partnerName.toLowerCase() === partnerObj.name.toLowerCase()) {
          totalInvoices++;
          if (inv.status === 'Lançado' || inv.status === 'Finalizado') {
            successfulInvoices++;
          } else if (inv.status === 'Divergência') {
            totalDivergences++;
          }
        }
      });
    });
  }

  const successPercent = totalInvoices > 0 ? Math.round((successfulInvoices / totalInvoices) * 100) : 100;
  
  return {
    total: totalInvoices,
    successRate: successPercent,
    divergences: totalDivergences
  };
}

function loadPartners() {
  const tbody = document.querySelector('#table-partners tbody');
  const searchQuery = document.getElementById('search-partner').value.toLowerCase();
  tbody.innerHTML = '';

  const filtered = state.partners.filter(p => {
    return p.name.toLowerCase().includes(searchQuery);
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--text-muted);">Nenhuma transportadora encontrada.</td></tr>`;
    return;
  }

  filtered.forEach(p => {
    const metrics = calculatePartnerMetrics(p.id);
    const badgeType = p.status === 'Ativo' ? 'badge-success' : 'badge-danger';
    
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="font-weight:600;">${p.name}</td>
      <td><span class="badge badge-info">${p.type}</span></td>
      <td><span class="badge ${badgeType}">${p.status}</span></td>
      <td style="font-weight:600; text-align: center;">${metrics.total}</td>
      <td style="text-align: center;">
        <span class="badge ${metrics.successRate >= 90 ? 'badge-success' : (metrics.successRate >= 50 ? 'badge-warning' : 'badge-danger')}">
          ${metrics.successRate}%
        </span>
      </td>
      <td style="text-align: center; font-weight:600; color: ${metrics.divergences > 0 ? 'var(--error-color)' : 'inherit'}">${metrics.divergences}</td>
      <td style="max-width: 250px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${p.notes || ''}">${p.notes || '-'}</td>
      <td>
        <div class="actions-cell">
          <button class="btn btn-secondary btn-sm" onclick="editPartner('${p.id}')">Editar</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

// Add Partner trigger
document.getElementById('btn-add-partner').addEventListener('click', () => {
  document.getElementById('partner-modal-title').textContent = "Cadastrar Transportadora";
  document.getElementById('partner-form-id').value = "";
  document.getElementById('form-partner').reset();
  document.getElementById('partner-form-type').value = "Transportadora";
  openModal('modal-partner');
  setTimeout(() => {
    document.getElementById('partner-form-name').focus();
  }, 100);
});

// Partner Form submit (Insert/Update)
document.getElementById('form-partner').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = document.getElementById('partner-form-id').value;
  const name = document.getElementById('partner-form-name').value.trim();
  const type = "Transportadora";
  const status = document.getElementById('partner-form-status').value;
  const notes = document.getElementById('partner-form-notes').value.trim();

  const dup = state.partners.find(p => p.name.toLowerCase() === name.toLowerCase() && p.id !== id);
  if (dup) {
    showToast("Transportadora com este nome já cadastrada!", "danger");
    return;
  }

  if (id) {
    const index = state.partners.findIndex(p => p.id === id);
    if (index !== -1) {
      const old = { ...state.partners[index] };
      state.partners[index] = { id, name, type, status, notes };
      logAction("Atualizar Transportadora", `Transportadora: ${name}. Antigo: [${old.status}], Novo: [${status}]`);
      showToast("Transportadora atualizada!", "success");
      closeActiveModal();
    }
  } else {
    const newPartner = { id: 'part_' + generateId(), name, type, status, notes };
    state.partners.push(newPartner);
    logAction("Cadastrar Transportadora", `Nova transportadora cadastrada: ${name}`);
    showToast("Transportadora cadastrada com sucesso!", "success");
    
    // Auto-reopen quick form reset
    document.getElementById('partner-form-name').value = '';
    document.getElementById('partner-form-notes').value = '';
    document.getElementById('partner-form-status').value = 'Ativo';
    document.getElementById('partner-form-name').focus();
  }

  saveAll();
  loadPartners();
});

function editPartner(id) {
  const p = state.partners.find(item => item.id === id);
  if (!p) return;

  document.getElementById('partner-modal-title').textContent = "Editar Transportadora";
  document.getElementById('partner-form-id').value = p.id;
  document.getElementById('partner-form-name').value = p.name;
  document.getElementById('partner-form-status').value = p.status;
  document.getElementById('partner-form-notes').value = p.notes || "";
  
  openModal('modal-partner');
}

document.getElementById('search-partner').addEventListener('input', loadPartners);

// ----------------------------------------------------
// 2. CONTROLE DE LOTES / PACKS (WORKPLACE IN GRID 4x4)
// ----------------------------------------------------
function getPackAggregatedMetrics(pack) {
  if (!pack.invoices) pack.invoices = [];
  const total = pack.invoices.length;
  const launched = pack.invoices.filter(i => i.status === 'Lançado').length;
  const pending = pack.invoices.filter(i => i.status === 'Não Lançado').length;
  const divergence = pack.invoices.filter(i => i.status === 'Divergência').length;
  
  return {
    total,
    launched,
    pending,
    divergence,
    launchedRate: total > 0 ? Math.round((launched / total) * 100) : 0
  };
}

function loadPacks() {
  const gridContainer = document.getElementById('packs-grid-container');
  gridContainer.innerHTML = '';

  let gPacks = state.packs.length;
  let gInvoices = 0;
  let gLaunched = 0;
  let gPending = 0;
  let gDivergence = 0;

  state.packs.forEach(p => {
    const m = getPackAggregatedMetrics(p);
    gInvoices += m.total;
    gLaunched += m.launched;
    gPending += m.pending;
    gDivergence += m.divergence;
  });

  const gLaunchedRate = gInvoices > 0 ? Math.round((gLaunched / gInvoices) * 100) : 0;

  document.getElementById('kpi-pack-total').textContent = gPacks;
  document.getElementById('kpi-pack-total-invoices').textContent = gInvoices;
  document.getElementById('kpi-pack-launched-erp').textContent = `${gLaunched} (${gLaunchedRate}%)`;
  document.getElementById('kpi-pack-pending').textContent = gPending;
  document.getElementById('kpi-pack-divergence').textContent = gDivergence;

  if (state.packs.length === 0) {
    gridContainer.innerHTML = `<div style="grid-column: span 4; text-align: center; color: var(--text-muted); padding: 3rem 0;">Nenhum Lote cadastrado. Crie um lote para iniciar.</div>`;
    return;
  }

  state.packs.forEach(p => {
    const m = getPackAggregatedMetrics(p);
    
    const card = document.createElement('div');
    card.className = 'pack-card';
    card.innerHTML = `
      <div class="pack-card-header">
        <span class="pack-card-code">${p.code}</span>
        <button class="pack-card-delete-btn" onclick="event.stopPropagation(); deletePack('${p.id}');" title="Excluir Lote">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>
      <div class="pack-card-dates">
        <div>Saída CD: <strong>${formatDateBR(p.departureDate)}</strong></div>
        <div>Chegada: <strong>${formatDateBR(p.arrivalDate)}</strong></div>
      </div>
      <div class="pack-card-footer">
        <div class="pack-card-invoices-count">
          <span>Total Faturas</span>
          <strong>${m.total} (${m.launched} Lançadas)</strong>
        </div>
        <div class="progress-container" style="margin: 0; background-color: var(--bg-primary);">
          <div class="progress-bar" style="width: ${m.launchedRate}%;"></div>
        </div>
      </div>
    `;
    
    card.onclick = () => openPackDetail(p.id);
    gridContainer.appendChild(card);
  });
}

document.getElementById('btn-add-pack').addEventListener('click', () => {
  document.getElementById('form-pack').reset();
  openModal('modal-pack');
});

document.getElementById('form-pack').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = document.getElementById('pack-form-code').value.trim();
  const departureDate = document.getElementById('pack-form-departure').value;
  const arrivalDate = document.getElementById('pack-form-arrival').value;

  const dup = state.packs.find(p => p.code.toLowerCase() === code.toLowerCase());
  if (dup) {
    showToast("Código de lote já cadastrado!", "danger");
    return;
  }

  const newPack = {
    id: 'pack_' + generateId(),
    code,
    departureDate,
    arrivalDate,
    celebrated: false,
    invoices: []
  };

  state.packs.push(newPack);
  logAction("Criar Lote", `Lote ${code} criado (Saída: ${departureDate}, Chegada: ${arrivalDate})`);
  showToast("Lote criado com sucesso!", "success");
  
  saveAll();
  closeActiveModal();
  loadPacks();
});

function deletePack(id) {
  const pack = state.packs.find(p => p.id === id);
  if (!pack) return;

  if (confirm(`Tem certeza que deseja excluir o lote "${pack.code}"? TODAS as faturas associadas a ele serão excluídas.`)) {
    state.packs = state.packs.filter(p => p.id !== id);
    logAction("Excluir Lote", `Lote ${pack.code} e suas faturas foram deletados.`);
    showToast("Lote excluído com sucesso!", "success");
    saveAll();
    loadPacks();
  }
}

// ----------------------------------------------------
// 3. DETALHAMENTO DO LOTE & INVOICES CONTROLS
// ----------------------------------------------------
let activePackId = null;
let activeContextPackId = null;
let activeContextInvoiceId = null;

function openPackDetail(packId) {
  activePackId = packId;
  switchView('pack-detail');
  loadPackDetail();
}

document.getElementById('btn-back-packs').addEventListener('click', () => {
  switchView('packs');
});

function loadPackDetail() {
  const pack = state.packs.find(p => p.id === activePackId);
  if (!pack) return;

  document.getElementById('detail-pack-code').innerHTML = `Lote: <span style="color:var(--accent-color);">${pack.code}</span>`;
  document.getElementById('detail-pack-departure').textContent = formatDateBR(pack.departureDate);
  document.getElementById('detail-pack-arrival').textContent = formatDateBR(pack.arrivalDate);

  const selectFastPartner = document.getElementById('fast-inv-partner');
  const selectEditPartner = document.getElementById('invoice-form-partner');
  
  let options = '<option value="">Selecione...</option>';
  state.partners.forEach(p => {
    if (p.status === 'Ativo') {
      options += `<option value="${p.id}">${p.name}</option>`;
    }
  });
  
  const prevSelectedFast = selectFastPartner.value;
  selectFastPartner.innerHTML = options;
  selectEditPartner.innerHTML = options;
  if (prevSelectedFast && state.partners.find(p => p.id === prevSelectedFast && p.status === 'Ativo')) {
    selectFastPartner.value = prevSelectedFast;
  }

  renderPackAlerts(pack);
  renderGroupedInvoices(pack);
}

function renderPackAlerts(pack) {
  const alertsContainer = document.getElementById('pack-alerts-container');
  alertsContainer.innerHTML = '';

  let overdueCount = 0;
  let nearDueCount = 0;

  if (!pack.invoices) pack.invoices = [];
  pack.invoices.forEach(inv => {
    if (inv.status !== 'Lançado') {
      const diffDays = getDaysDiffFromToday(inv.dueDate);
      if (diffDays < 0) {
        overdueCount++;
      } else if (diffDays <= 2) {
        nearDueCount++;
      }
    }
  });

  if (overdueCount > 0) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-alert danger btn-sm';
    btn.innerHTML = `⚠️ Vencidas (${overdueCount})`;
    btn.onclick = () => openAlertInvoicesModal('overdue');
    alertsContainer.appendChild(btn);
  }

  if (nearDueCount > 0) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-alert warning btn-sm';
    btn.innerHTML = `⏰ Próximas de Vencer (${nearDueCount})`;
    btn.onclick = () => openAlertInvoicesModal('neardue');
    alertsContainer.appendChild(btn);
  }
}

function openAlertInvoicesModal(type) {
  const pack = state.packs.find(p => p.id === activePackId);
  if (!pack) return;

  const modalTitle = document.getElementById('alert-invoices-modal-title');
  const modalDesc = document.getElementById('alert-invoices-modal-description');
  const tbody = document.querySelector('#table-alert-invoices tbody');
  tbody.innerHTML = '';

  let list = [];

  pack.invoices.forEach(inv => {
    if (inv.status !== 'Lançado') {
      const diffDays = getDaysDiffFromToday(inv.dueDate);
      if (type === 'overdue' && diffDays < 0) {
        list.push({ ...inv, diffDays });
      } else if (type === 'neardue' && diffDays >= 0 && diffDays <= 2) {
        list.push({ ...inv, diffDays });
      }
    }
  });

  list.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));

  if (type === 'overdue') {
    modalTitle.textContent = `Faturas Vencidas (${list.length})`;
    modalDesc.innerHTML = `Faturas pendentes vencidas no CD, clique duplo para localizá-la no lote.`;
  } else {
    modalTitle.textContent = `Faturas Próximas de Vencer (${list.length})`;
    modalDesc.innerHTML = `Faturas com vencimento iminente no CD, clique duplo para navegar.`;
  }

  list.forEach(inv => {
    const partner = state.partners.find(p => p.id === inv.partnerId);
    const partnerName = partner ? partner.name : 'Desconhecido';
    
    const tr = document.createElement('tr');
    tr.style.cursor = 'pointer';
    tr.innerHTML = `
      <td><strong>${pack.code}</strong></td>
      <td><span style="font-weight:bold;">${inv.number}</span> <span class="badge badge-info" style="font-size:0.6rem;">${inv.type}</span></td>
      <td>${partnerName}</td>
      <td style="color:var(--error-color); font-weight:bold;">${formatDateBR(inv.dueDate)} (Em ${inv.diffDays} dias)</td>
      <td><span class="badge ${inv.status === 'Divergência' ? 'badge-danger' : 'badge-gray'}">${inv.status}</span></td>
    `;
    
    tr.addEventListener('dblclick', () => {
      closeActiveModal();
      navigateToInvoiceAndHighlight(pack.id, inv.id);
    });
    
    tbody.appendChild(tr);
  });

  openModal('modal-alert-invoices');
}

// Fast invoice submit
document.getElementById('form-fast-invoice').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!activePackId) return;

  const partnerId = document.getElementById('fast-inv-partner').value;
  const number = document.getElementById('fast-inv-number').value.trim();
  const type = document.getElementById('fast-inv-type').value;
  const dueDate = document.getElementById('fast-inv-duedate').value;

  const pack = state.packs.find(p => p.id === activePackId);
  if (!pack) return;

  const dupCheck = checkInvoiceDuplicity(number, partnerId, activePackId);
  if (dupCheck.local) {
    showToast(`Esta fatura (${number}) já existe neste lote para a mesma transportadora!`, "danger");
    return;
  }

  const newInvoice = {
    id: 'inv_' + generateId(),
    number,
    type,
    partnerId,
    dueDate,
    status: 'Não Lançado',
    timeline: [
      { timestamp: new Date().toISOString(), action: "Criada no Lote", user: state.settings.operatorName }
    ]
  };

  if (!pack.invoices) pack.invoices = [];
  pack.invoices.push(newInvoice);
  logAction("Adicionar Fatura", `Fatura ${number} (${type}) adicionada ao lote ${pack.code}.`);
  showToast(`Fatura ${number} adicionada!`, "success");

  document.getElementById('fast-inv-number').value = '';
  document.getElementById('fast-inv-number').focus();

  pack.celebrated = false;

  saveAll();
  loadPackDetail();
});

// Render grouped faturas
function renderGroupedInvoices(pack) {
  const container = document.getElementById('pack-invoices-grouped-container');
  container.innerHTML = '';

  if (!pack.invoices || pack.invoices.length === 0) {
    container.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 3rem 0; font-size: 0.95rem;">Nenhuma fatura cadastrada neste lote. Use a entrada rápida acima.</div>`;
    return;
  }

  const grouped = {};
  pack.invoices.forEach(inv => {
    if (!grouped[inv.partnerId]) {
      grouped[inv.partnerId] = [];
    }
    grouped[inv.partnerId].push(inv);
  });

  const todayStr = new Date().toISOString().split('T')[0];

  Object.keys(grouped).forEach(partnerId => {
    const partner = state.partners.find(p => p.id === partnerId);
    const partnerName = partner ? partner.name : "Transportadora Deletada";
    const invoices = grouped[partnerId];

    const partnerGroupDiv = document.createElement('div');
    partnerGroupDiv.className = 'panel';
    partnerGroupDiv.style.backgroundColor = 'rgba(31, 41, 55, 0.2)';
    partnerGroupDiv.style.border = '1px solid var(--border-color)';
    partnerGroupDiv.style.padding = '1.25rem';
    partnerGroupDiv.style.marginBottom = '1.25rem';

    partnerGroupDiv.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; border-bottom: 1px solid var(--border-color); padding-bottom: 0.5rem;">
        <h3 style="font-family: var(--font-title); font-size: 1.1rem; font-weight:600; display:flex; align-items:center; gap:0.5rem; color:var(--text-primary);">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          ${partnerName}
        </h3>
        <span style="font-size: 0.8rem; color: var(--text-secondary); font-weight: 500;">
          Total: ${invoices.length} faturas
        </span>
      </div>
    `;

    const tableWrapper = document.createElement('div');
    tableWrapper.className = 'responsive-table-wrapper';
    const table = document.createElement('table');
    table.className = 'custom-table';
    table.innerHTML = `
      <thead>
        <tr>
          <th>Número da Fatura</th>
          <th>Tipo</th>
          <th>Vencimento</th>
          <th>Status (Clique para alterar)</th>
          <th style="text-align:right; font-size:0.75rem; color:var(--text-muted); font-weight:normal;">* Clique com o botão direito para editar/excluir</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector('tbody');

    invoices.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));

    invoices.forEach(inv => {
      const isOverdue = inv.dueDate < todayStr && inv.status !== 'Lançado';
      const tr = document.createElement('tr');
      tr.id = `invoice-row-${inv.id}`;
      tr.style.cursor = 'context-menu';
      if (isOverdue) {
        tr.className = 'overdue-row';
      }

      const dupCheck = checkInvoiceDuplicity(inv.number, inv.partnerId, pack.id);
      let duplicateWarningHtml = '';
      if (dupCheck.externalCode) {
        duplicateWarningHtml = `
          <span class="badge badge-warning duplicity-warning" title="Duplicada: Fatura cadastrada no Lote ${dupCheck.externalCode} (Chegada: ${formatDateBR(dupCheck.externalArrival)})">
            Duplicada
          </span>
        `;
      }

      let badgeClass = 'badge-gray';
      if (inv.status === 'Lançado') badgeClass = 'badge-success';
      if (inv.status === 'Divergência') badgeClass = 'badge-danger';

      tr.innerHTML = `
        <td>
          ${isOverdue ? '<span class="overdue-indicator" title="Fatura Vencida e Pendente!"></span>' : ''}
          <span style="font-weight:bold; cursor:pointer; text-decoration: underline;" onclick="viewInvoiceAudit('${pack.id}', '${inv.id}')">${inv.number}</span>
          ${duplicateWarningHtml}
        </td>
        <td><span class="badge ${inv.type === 'CTE' ? 'badge-info' : 'badge-purple'}">${inv.type}</span></td>
        <td style="font-size:0.85rem; color:${isOverdue ? 'var(--error-color)' : 'inherit'}; font-weight:${isOverdue ? 'bold' : 'normal'};">
          ${formatDateBR(inv.dueDate)}
        </td>
        <td>
          <span class="badge ${badgeClass} clickable-badge" onclick="toggleInvoiceStatusDirect('${pack.id}', '${inv.id}')">
            ${inv.status}
          </span>
        </td>
        <td style="text-align:right; font-size:0.75rem; color:var(--text-muted);">
          Right-Click
        </td>
      `;

      tr.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showContextMenu(e, pack.id, inv.id);
      });

      tbody.appendChild(tr);
    });

    tableWrapper.appendChild(table);
    partnerGroupDiv.appendChild(tableWrapper);
    container.appendChild(partnerGroupDiv);
  });
}

function showContextMenu(e, packId, invoiceId) {
  activeContextPackId = packId;
  activeContextInvoiceId = invoiceId;
  
  const menu = document.getElementById('invoice-context-menu');
  menu.style.display = 'block';
  menu.style.left = `${e.pageX}px`;
  menu.style.top = `${e.pageY}px`;
  
  const closeMenu = () => {
    menu.style.display = 'none';
    document.removeEventListener('click', closeMenu);
    document.removeEventListener('scroll', closeMenu);
  };
  
  setTimeout(() => {
    document.addEventListener('click', closeMenu);
    document.addEventListener('scroll', closeMenu);
  }, 50);
}

// Bind custom context menu items
document.getElementById('ctx-edit-invoice').addEventListener('click', () => {
  if (activeContextPackId && activeContextInvoiceId) {
    openEditInvoiceModal(activeContextPackId, activeContextInvoiceId);
  }
});

document.getElementById('ctx-delete-invoice').addEventListener('click', () => {
  if (activeContextPackId && activeContextInvoiceId) {
    deleteInvoice(activeContextPackId, activeContextInvoiceId);
  }
});

function toggleInvoiceStatusDirect(packId, invoiceId) {
  const pack = state.packs.find(p => p.id === packId);
  if (!pack) return;
  const inv = pack.invoices.find(i => i.id === invoiceId);
  if (!inv) return;

  const oldStatus = inv.status;
  let newStatus = 'Não Lançado';

  if (oldStatus === 'Não Lançado') {
    newStatus = 'Lançado';
  } else if (oldStatus === 'Lançado') {
    newStatus = 'Divergência';
  } else {
    newStatus = 'Não Lançado';
  }

  if (newStatus === 'Divergência') {
    document.getElementById('discrepancy-form-source-context').value = 'pack';
    document.getElementById('discrepancy-form-pack-id').value = packId;
    document.getElementById('discrepancy-form-invoice-id').value = invoiceId;
    document.getElementById('discrepancy-form-doc-number').value = inv.number;
    document.getElementById('form-discrepancy').reset();
    openModal('modal-discrepancy');
  } else {
    inv.status = newStatus;
    inv.timeline.push({
      timestamp: new Date().toISOString(),
      action: `Status alterado de "${oldStatus}" para "${newStatus}" (Click rápido)`,
      user: state.settings.operatorName
    });
    logAction("Status Fatura", `Fatura ${inv.number} (Lote: ${pack.code}) alterada para ${newStatus}.`);
    showToast(`Status da fatura ${inv.number} alterado para ${newStatus}!`, "success");
    
    saveAll();
    loadPackDetail();
    
    checkPackCompletionCelebration(pack);
  }
}

function checkPackCompletionCelebration(pack) {
  const m = getPackAggregatedMetrics(pack);
  if (m.total > 0 && m.launched === m.total && !pack.celebrated) {
    pack.celebrated = true;
    saveAll();
    
    AudioSynth.playSuccess();
    document.getElementById('celebration-overlay').style.display = 'flex';
  }
}

function closeCelebration() {
  document.getElementById('celebration-overlay').style.display = 'none';
}

function openEditInvoiceModal(packId, invoiceId) {
  const pack = state.packs.find(p => p.id === packId);
  if (!pack) return;
  const inv = pack.invoices.find(i => i.id === invoiceId);
  if (!inv) return;

  document.getElementById('invoice-form-id').value = invoiceId;
  document.getElementById('invoice-form-pack-id').value = packId;
  document.getElementById('invoice-form-partner').value = inv.partnerId;
  document.getElementById('invoice-form-number').value = inv.number;
  document.getElementById('invoice-form-type').value = inv.type;
  document.getElementById('invoice-form-duedate').value = inv.dueDate;
  document.getElementById('invoice-form-status').value = inv.status;

  openModal('modal-invoice');
}

document.getElementById('form-invoice').addEventListener('submit', (e) => {
  e.preventDefault();
  const packId = document.getElementById('invoice-form-pack-id').value;
  const invoiceId = document.getElementById('invoice-form-id').value;

  const pack = state.packs.find(p => p.id === packId);
  if (!pack) return;
  const inv = pack.invoices.find(i => i.id === invoiceId);
  if (!inv) return;

  const number = document.getElementById('invoice-form-number').value.trim();
  const partnerId = document.getElementById('invoice-form-partner').value;
  const type = document.getElementById('invoice-form-type').value;
  const dueDate = document.getElementById('invoice-form-duedate').value;
  const status = document.getElementById('invoice-form-status').value;

  const dupCheck = checkInvoiceDuplicity(number, partnerId, packId);
  if (dupCheck.local && (inv.number !== number || inv.partnerId !== partnerId)) {
    showToast(`Já existe uma fatura com número ${number} para essa transportadora neste lote!`, "danger");
    return;
  }

  const old = { ...inv };
  
  inv.number = number;
  inv.partnerId = partnerId;
  inv.type = type;
  inv.dueDate = dueDate;
  
  if (status === 'Divergência' && inv.status !== 'Divergência') {
    inv.status = 'Divergência';
    inv.timeline.push({
      timestamp: new Date().toISOString(),
      action: `Editada e alterada para Divergência`,
      user: state.settings.operatorName
    });
    closeActiveModal();
    setTimeout(() => {
      document.getElementById('discrepancy-form-source-context').value = 'pack';
      document.getElementById('discrepancy-form-pack-id').value = packId;
      document.getElementById('discrepancy-form-invoice-id').value = invoiceId;
      document.getElementById('discrepancy-form-doc-number').value = inv.number;
      document.getElementById('form-discrepancy').reset();
      openModal('modal-discrepancy');
    }, 200);
    return;
  }

  inv.status = status;
  inv.timeline.push({
    timestamp: new Date().toISOString(),
    action: `Fatura editada. Número: ${number}, Status: ${status}`,
    user: state.settings.operatorName
  });

  logAction("Editar Fatura", `Fatura ${old.number} editada para ${number} (Status: ${status}) no lote ${pack.code}.`);
  showToast("Fatura atualizada com sucesso!", "success");

  pack.celebrated = false;

  saveAll();
  closeActiveModal();
  loadPackDetail();
  
  checkPackCompletionCelebration(pack);
});

function deleteInvoice(packId, invoiceId) {
  const pack = state.packs.find(p => p.id === packId);
  if (!pack) return;
  const inv = pack.invoices.find(i => i.id === invoiceId);
  if (!inv) return;

  if (confirm(`Tem certeza de que deseja excluir a fatura "${inv.number}"?`)) {
    pack.invoices = pack.invoices.filter(i => i.id !== invoiceId);
    logAction("Excluir Fatura", `Fatura ${inv.number} excluída do lote ${pack.code}.`);
    showToast("Fatura excluída!", "success");
    
    saveAll();
    loadPackDetail();
  }
}

function viewInvoiceAudit(packId, invoiceId) {
  const pack = state.packs.find(p => p.id === packId);
  if (!pack) return;
  const inv = pack.invoices.find(i => i.id === invoiceId);
  if (!inv) return;

  renderAuditModal(inv.number, inv.timeline);
}

function renderAuditModal(number, timeline) {
  document.getElementById('audit-trail-modal-title').textContent = `Auditoria da Fatura: ${number}`;
  const tDiv = document.getElementById('audit-trail-timeline');
  tDiv.innerHTML = '';

  if (!timeline || timeline.length === 0) {
    tDiv.innerHTML = `<div style="text-align:center; color:var(--text-muted);">Sem registros de auditoria.</div>`;
  } else {
    timeline.forEach(t => {
      const item = document.createElement('div');
      item.className = 'timeline-item';
      
      let isSuccess = t.action.includes('Lançada') || t.action.includes('sucesso') || t.action.includes('Recebido');
      let isDanger = t.action.includes('Divergência') || t.action.includes('Erro');
      let isWarning = t.action.includes('Cancelada') || t.action.includes('Não');
      
      if (isSuccess) item.classList.add('success');
      else if (isDanger) item.classList.add('danger');
      else if (isWarning) item.classList.add('warning');
      
      item.innerHTML = `
        <div class="timeline-meta">${new Date(t.timestamp).toLocaleString('pt-BR')} | Por: <strong>${t.user || 'Desconhecido'}</strong></div>
        <div class="timeline-desc">${t.action}</div>
      `;
      tDiv.appendChild(item);
    });
  }
  openModal('modal-audit-trail');
}

// ----------------------------------------------------
// 6. HISTÓRICO DE CONFERÊNCIAS PASSADAS
// ----------------------------------------------------
let selectedHistoryConfId = null;

function loadHistory() {
  const listPane = document.getElementById('history-list-pane');
  listPane.innerHTML = '';

  const filterInspector = document.getElementById('history-filter-inspector').value.toLowerCase();
  const filterType = document.getElementById('history-filter-type').value;
  const filterDate = document.getElementById('history-filter-date').value;

  const filtered = state.pastConferences.filter(conf => {
    const matchInspector = conf.inspector.toLowerCase().includes(filterInspector);
    const matchType = filterType === 'ALL' ? true : conf.type === filterType;
    const matchDate = filterDate ? conf.arrivalDate === filterDate : true;
    return matchInspector && matchType && matchDate;
  });

  if (filtered.length === 0) {
    listPane.innerHTML = `<div style="text-align:center; color:var(--text-muted); padding: 2rem 0; font-size:0.9rem;">Nenhuma conferência passada encontrada.</div>`;
    document.getElementById('history-detail-pane').style.display = 'block';
    document.getElementById('history-empty-state').style.display = 'flex';
    document.getElementById('history-detail-content').style.display = 'none';
    return;
  }

  filtered.forEach(conf => {
    const total = conf.expectedInvoices.length;
    const received = conf.expectedInvoices.filter(i => i.status !== 'Não Recebido').length;
    const rate = total > 0 ? Math.round((received / total) * 100) : 0;

    const div = document.createElement('div');
    div.className = `history-card ${selectedHistoryConfId === conf.id ? 'active' : ''}`;
    div.onclick = () => selectHistoryConference(conf.id);

    div.innerHTML = `
      <div class="flex-between">
        <strong style="color:var(--accent-color);">${conf.type} | ${conf.inspector}</strong>
        <span class="badge ${rate >= 80 ? 'badge-success' : 'badge-warning'}">${rate}% Eficácia</span>
      </div>
      <div style="font-size:0.75rem; color:var(--text-secondary); margin-top: 0.25rem;">
        Chegada: ${formatDateBR(conf.arrivalDate)} às ${conf.arrivalTime}
      </div>
      <div style="font-size:0.75rem; color:var(--text-muted); margin-top: 0.15rem;">
        ${received} de ${total} documentos físicos entregues
      </div>
    `;
    listPane.appendChild(div);
  });

  if (selectedHistoryConfId) {
    renderHistoryDetails(selectedHistoryConfId);
  }
}

function selectHistoryConference(confId) {
  selectedHistoryConfId = confId;
  document.querySelectorAll('.history-card').forEach(card => card.classList.remove('active'));
  loadHistory();
}

function renderHistoryDetails(confId) {
  const conf = state.pastConferences.find(c => c.id === confId);
  if (!conf) return;

  document.getElementById('history-empty-state').style.display = 'none';
  const content = document.getElementById('history-detail-content');
  content.style.display = 'block';

  const total = conf.expectedInvoices.length;
  const received = conf.expectedInvoices.filter(i => i.status !== 'Não Recebido').length;
  const rate = total > 0 ? Math.round((received / total) * 100) : 0;

  document.getElementById('history-detail-title').textContent = `Conferência Física (${conf.type})`;
  document.getElementById('history-detail-inspector').textContent = conf.inspector;
  document.getElementById('history-detail-date').textContent = `${formatDateBR(conf.arrivalDate)} às ${conf.arrivalTime}`;
  document.getElementById('history-detail-type').textContent = conf.type;
  document.getElementById('history-detail-rate').textContent = `${rate}% (${received}/${total})`;

  const tbody = document.querySelector('#table-history-detail-docs tbody');
  tbody.innerHTML = '';

  conf.expectedInvoices.forEach(inv => {
    let finalBadge = 'badge-gray';
    if (inv.status === 'Lançado' || inv.status === 'Finalizado') finalBadge = 'badge-success';
    if (inv.status === 'Não Recebido') finalBadge = 'badge-gray';
    if (inv.status === 'Divergência') finalBadge = 'badge-danger';
    if (inv.status === 'Recebido') finalBadge = 'badge-info';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span style="font-weight:bold; cursor:pointer; text-decoration:underline;" onclick="viewHistoryDocAudit('${confId}', '${inv.number}')">${inv.number}</span></td>
      <td>${inv.partnerName}</td>
      <td><span class="badge ${finalBadge}">${inv.status}</span></td>
      <td>
        <button class="btn btn-secondary btn-icon" onclick="viewHistoryDocAudit('${confId}', '${inv.number}')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function viewHistoryDocAudit(confId, number) {
  const conf = state.pastConferences.find(c => c.id === confId);
  if (!conf) return;
  const inv = conf.expectedInvoices.find(i => i.number === number);
  if (!inv) return;

  renderAuditModal(inv.number, inv.timeline);
}

document.getElementById('history-filter-inspector').addEventListener('input', loadHistory);
document.getElementById('history-filter-type').addEventListener('change', loadHistory);
document.getElementById('history-filter-date').addEventListener('change', loadHistory);

// ----------------------------------------------------
// 7. LOGS DE AUDITORIA DO SISTEMA
// ----------------------------------------------------
function loadLogs() {
  const tbody = document.querySelector('#table-logs tbody');
  const query = document.getElementById('search-log').value.toLowerCase();
  tbody.innerHTML = '';

  const filtered = state.auditLogs.filter(log => {
    return log.user.toLowerCase().includes(query) || 
           log.action.toLowerCase().includes(query) || 
           log.details.toLowerCase().includes(query);
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Nenhum log encontrado.</td></tr>`;
    return;
  }

  filtered.forEach(log => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="font-family: monospace; font-size: 0.8rem; color:var(--text-muted);">${new Date(log.timestamp).toLocaleString('pt-BR')}</td>
      <td><strong>${log.user}</strong></td>
      <td><span class="badge badge-gray">${log.action}</span></td>
      <td style="max-width: 450px; font-size: 0.85rem; word-break: break-all;">${log.details}</td>
    `;
    tbody.appendChild(tr);
  });
}

document.getElementById('search-log').addEventListener('input', loadLogs);

// ----------------------------------------------------
// 8. RELATÓRIOS E INDICADORES OPERACIONAIS (ANALYTICS)
// ----------------------------------------------------
function loadDashboard() {
  let totalDocs = 0;
  let totalReceived = 0;
  let totalLaunched = 0;
  let totalDivergences = 0;
  let totalMinutes = 0;
  let speedRunCount = 0;

  const carrierStats = {};
  const monthlyStats = {};

  function addCarrierStat(partnerId, isExpected, isDivergence) {
    const partner = state.partners.find(p => p.id === partnerId);
    if (!partner) return;

    if (!carrierStats[partner.name]) {
      carrierStats[partner.name] = { expectedCount: 0, problemCount: 0 };
    }
    if (isExpected) carrierStats[partner.name].expectedCount++;
    if (isDivergence) carrierStats[partner.name].problemCount++;
  }

  function addMonthlyStat(dateStr, isExpected, isReceived) {
    if (!dateStr) return;
    const parts = dateStr.split('-');
    if (parts.length < 2) return;
    const key = `${parts[1]}/${parts[0]}`;

    if (!monthlyStats[key]) {
      monthlyStats[key] = { expected: 0, received: 0 };
    }
    if (isExpected) monthlyStats[key].expected++;
    if (isReceived) monthlyStats[key].received++;
  }

  state.packs.forEach(p => {
    if (!p.invoices) p.invoices = [];
    addMonthlyStat(p.arrivalDate, p.invoices.length, p.invoices.filter(i => i.status !== 'Não Lançado').length);
    
    p.invoices.forEach(inv => {
      totalDocs++;
      const receivedPhysical = inv.status !== 'Não Lançado';
      if (receivedPhysical) {
        totalReceived++;
      }

      if (inv.status === 'Lançado') {
        totalLaunched++;
        
        const creationStep = inv.timeline.find(t => t.action.includes("Criada") || t.action.includes("Adicionada"));
        const launchStep = inv.timeline.find(t => t.action.includes("Lançamento") || t.action.includes("Lançada"));
        
        if (creationStep && launchStep) {
          const diffMs = new Date(launchStep.timestamp) - new Date(creationStep.timestamp);
          const diffMin = Math.round(diffMs / 60000);
          totalMinutes += diffMin;
          speedRunCount++;
        }
      } else if (inv.status === 'Divergência') {
        totalDivergences++;
      }

      addCarrierStat(inv.partnerId, true, inv.status === 'Divergência');
    });
  });

  state.pastConferences.forEach(conf => {
    addMonthlyStat(conf.arrivalDate, conf.expectedInvoices.length, conf.expectedInvoices.filter(i => i.status !== 'Não Recebido').length);

    conf.expectedInvoices.forEach(inv => {
      totalDocs++;
      const isReceived = inv.status !== 'Não Recebido';
      if (isReceived) {
        totalReceived++;
      }

      if (inv.status === 'Lançado' || inv.status === 'Finalizado') {
        totalLaunched++;

        const receivedStep = inv.timeline.find(t => t.action.includes("Recebido"));
        const launchStep = inv.timeline.find(t => t.action.includes("Lançamento") || t.action.includes("Finalizado"));
        
        if (receivedStep && launchStep) {
          const diffMs = new Date(launchStep.timestamp) - new Date(receivedStep.timestamp);
          const diffMin = Math.round(diffMs / 60000);
          totalMinutes += diffMin;
          speedRunCount++;
        }
      } else if (inv.status === 'Divergência') {
        totalDivergences++;
      }

      const partner = state.partners.find(p => p.name.toLowerCase() === inv.partnerName.toLowerCase());
      if (partner) {
        addCarrierStat(partner.id, true, inv.status === 'Divergência');
      }
    });
  });

  const rxRate = totalDocs > 0 ? Math.round((totalReceived / totalDocs) * 100) : 0;
  const launchRate = totalReceived > 0 ? Math.round((totalLaunched / totalReceived) * 100) : 0;
  const avgSpeed = speedRunCount > 0 ? Math.round(totalMinutes / speedRunCount) : null;

  document.getElementById('kpi-total-docs').textContent = totalDocs;
  document.getElementById('kpi-received-rate').textContent = `${rxRate}%`;
  document.getElementById('kpi-launched-rate').textContent = `${launchRate}%`;
  document.getElementById('kpi-total-divergences').textContent = totalDivergences;
  document.getElementById('kpi-speed-run').textContent = avgSpeed !== null ? `${avgSpeed} min` : '-';

  const rankBody = document.querySelector('#table-carrier-irregularities tbody');
  rankBody.innerHTML = '';

  const ranking = Object.keys(carrierStats).map(name => {
    const stats = carrierStats[name];
    const rate = stats.expectedCount > 0 ? Math.round((stats.problemCount / stats.expectedCount) * 100) : 0;
    return { name, ...stats, rate };
  });

  ranking.sort((a, b) => b.rate - a.rate);

  if (ranking.length === 0) {
    rankBody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Sem transportadoras avaliadas.</td></tr>`;
  } else {
    ranking.forEach(r => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-weight:600;">${r.name}</td>
        <td style="text-align:center;">${r.expectedCount}</td>
        <td style="text-align:center; color:var(--error-color); font-weight:600;">${r.problemCount}</td>
        <td>
          <span class="badge ${r.rate >= 20 ? 'badge-danger' : (r.rate > 0 ? 'badge-warning' : 'badge-success')}">
            ${r.rate}% desvios
          </span>
        </td>
      `;
      rankBody.appendChild(tr);
    });
  }

  const monthBody = document.querySelector('#table-monthly-efficiency tbody');
  monthBody.innerHTML = '';

  const monthlyList = Object.keys(monthlyStats).map(key => {
    const data = monthlyStats[key];
    const efficiency = data.expected > 0 ? Math.round((data.received / data.expected) * 100) : 0;
    return { month: key, ...data, efficiency };
  });

  monthlyList.sort((a, b) => {
    const partsA = a.month.split('/');
    const partsB = b.month.split('/');
    return new Date(partsB[1], partsB[0] - 1) - new Date(partsA[1], partsA[0] - 1);
  });

  if (monthlyList.length === 0) {
    monthBody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Sem históricos de lançamentos mensais.</td></tr>`;
  } else {
    monthlyList.forEach(m => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="font-weight:600;">${m.month}</td>
        <td style="text-align:center;">${m.expected}</td>
        <td style="text-align:center;">${m.received}</td>
        <td>
          <span class="badge ${m.efficiency >= 85 ? 'badge-success' : 'badge-warning'}">
            ${m.efficiency}%
          </span>
        </td>
      `;
      monthBody.appendChild(tr);
    });
  }
}

// ----------------------------------------------------
// 9. CONFIGURAÇÕES E ATALHOS
// ----------------------------------------------------
function loadSettings() {
  document.getElementById('settings-operator-name').value = state.settings.operatorName;
}

document.getElementById('btn-save-settings').addEventListener('click', () => {
  const name = document.getElementById('settings-operator-name').value.trim();
  if (name) {
    state.settings.operatorName = name;
    document.getElementById('footer-operator').textContent = name;
    saveAll();
    logAction("Perfil Operador", `Nome do operador ativo alterado para ${name}.`);
    showToast("Perfil de operador atualizado!", "success");
  }
});

document.getElementById('btn-reset-db').addEventListener('click', () => {
  if (confirm("ATENÇÃO: Deseja realmente resetar o banco de dados? Todos os registros atuais de parceiros, faturas, lotes, conferências e logs serão apagados permanentemente.")) {
    localStorage.clear();
    if (isElectron) {
      try {
        const files = ['partners', 'packs', 'activeConference', 'pastConferences', 'auditLogs', 'desktopPositions', 'customFolders', 'settings', 'demo_loaded'];
        files.forEach(f => {
          const filePath = path.join(userDataPath, `${f}.json`);
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
          }
        });
      } catch (e) {
        console.error("Erro ao deletar arquivos:", e);
      }
    }
    
    // Set demo_loaded to true in storage so it doesn't reload on next startup
    Storage.write('demo_loaded', true);
    
    // Clear current state completely
    state.partners = [];
    state.packs = [];
    state.activeConference = null;
    state.pastConferences = [];
    state.auditLogs = [];
    state.desktopPositions = {};
    state.customFolders = [];
    state.settings = {
      operatorName: "Operador CD",
      theme: "dark"
    };
    
    saveAll();
    applyTheme();
    
    logAction("Limpeza Total", "O operador apagou absolutamente todos os dados do banco de dados.");
    showToast("Banco de dados limpo com sucesso!", "success");
    switchView('desktop');
  }
});

document.getElementById('theme-toggle').addEventListener('click', () => {
  state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
  saveAll();
  applyTheme();
  showToast(`Tema ${state.settings.theme === 'dark' ? 'Escuro' : 'Claro'} ativado!`, "success");
});

// Forms discrepancy trigger
document.getElementById('form-discrepancy').addEventListener('submit', (e) => {
  e.preventDefault();
  
  const sourceContext = document.getElementById('discrepancy-form-source-context').value;
  const reason = document.getElementById('discrepancy-form-reason').value;
  const notes = document.getElementById('discrepancy-form-notes').value.trim();
  const number = document.getElementById('discrepancy-form-doc-number').value;

  if (sourceContext === 'pack') {
    const packId = document.getElementById('discrepancy-form-pack-id').value;
    const invoiceId = document.getElementById('discrepancy-form-invoice-id').value;

    const pack = state.packs.find(p => p.id === packId);
    if (!pack) return;
    const inv = pack.invoices.find(i => i.id === invoiceId);
    if (!inv) return;

    inv.status = 'Divergência';
    inv.discrepancy = { reason, notes };
    inv.timeline.push({
      timestamp: new Date().toISOString(),
      action: `Divergência apontada: ${reason}. Detalhes: ${notes}`,
      user: state.settings.operatorName
    });

    logAction("Divergência Lote", `Divergência apontada na fatura ${number} (Lote: ${pack.code}): ${reason}`);
    showToast(`Divergência apontada na fatura ${number}!`, "warning");
    AudioSynth.playError();
    
    saveAll();
    loadPackDetail();
  }
  
  closeActiveModal();
});

// Quick top-bar shortcuts triggers
document.getElementById('btn-quick-new-lote').addEventListener('click', () => {
  switchView('packs');
  document.getElementById('form-pack').reset();
  openModal('modal-pack');
});

document.getElementById('btn-quick-new-parceiro').addEventListener('click', () => {
  switchView('partners');
  document.getElementById('partner-modal-title').textContent = "Cadastrar Transportadora";
  document.getElementById('partner-form-id').value = "";
  document.getElementById('form-partner').reset();
  document.getElementById('partner-form-type').value = "Transportadora";
  openModal('modal-partner');
  setTimeout(() => {
    document.getElementById('partner-form-name').focus();
  }, 100);
});

// ----------------------------------------------------
// ATALHOS DE TECLADO GLOBAIS
// ----------------------------------------------------
document.addEventListener('keydown', (e) => {
  if (e.altKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    switchView('packs');
    document.getElementById('form-pack').reset();
    openModal('modal-pack');
  }

  if (e.altKey && e.key.toLowerCase() === 'p') {
    e.preventDefault();
    switchView('partners');
    document.getElementById('partner-modal-title').textContent = "Cadastrar Transportadora";
    document.getElementById('partner-form-id').value = "";
    document.getElementById('form-partner').reset();
    document.getElementById('partner-form-type').value = "Transportadora";
    openModal('modal-partner');
    setTimeout(() => {
      document.getElementById('partner-form-name').focus();
    }, 100);
  }

  if (e.altKey && e.key.toLowerCase() === 'c') {
    e.preventDefault();
    switchView('desktop');
  }

  if (e.altKey && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    switchView('dashboard');
  }

  if (e.key === 'Escape') {
    closeActiveModal();
  }
});

document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) {
      closeActiveModal();
    }
  });
});

// Initial load
window.addEventListener('DOMContentLoaded', () => {
  try {
    initDatabase();
  } catch (err) {
    console.error("Erro fatal de inicialização. Resetando localStorage...", err);
    localStorage.clear();
    initDatabase();
  }
  document.getElementById('footer-operator').textContent = state.settings.operatorName;
  switchView('desktop');
});
