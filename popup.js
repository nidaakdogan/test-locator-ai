// TestLocatorX Popup - Yeni Tasarım
class TestLocatorXPopup {
  constructor() {
    this.settings = {};
    this.currentTab = null;
    this.injectionRetries = 0;
    this.maxRetries = 3;
    
    this.init();
  }

  async init() {
    try {
    await this.loadSettings();
    this.setupEventListeners();
      this.checkCurrentTab();
      console.log('TLX[POPUP] Popup initialized');
    } catch (error) {
      console.error('TLX[POPUP] Init error:', error);
      this.updateStatus('error', 'Popup başlatılamadı');
    }
  }

  async loadSettings() {
    try {
      const response = await chrome.storage.local.get([
        'hoverMode',
        'clickMode',
        'jsonRecords'
      ]);
      
      this.settings = {
        hoverMode: response.hoverMode || false,
        clickMode: response.clickMode || false,
        jsonRecords: response.jsonRecords || []
      };
      
      // UI'ı güncelle
        this.updateToggleStates();
      
    } catch (error) {
      console.error('TLX[POPUP] Settings load error:', error);
    }
  }

  setupEventListeners() {
    // Toggle switches
    document.getElementById('hoverMode').addEventListener('change', (e) => {
      this.toggleMode('hoverMode', e.target.checked);
    });

    document.getElementById('clickMode').addEventListener('change', (e) => {
      this.toggleMode('clickMode', e.target.checked);
    });

    // Dashboard button
    document.getElementById('dashboardBtn').addEventListener('click', () => {
      this.openDashboard();
    });

    // Footer butonları kaldırıldı
  }

  async checkCurrentTab() {
    try {
      this.updateStatus('info', 'Content script kontrol ediliyor...');
      
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      this.currentTab = tab;
      
      if (!tab) {
        this.updateStatus('error', 'Aktif sekme bulunamadı');
        return;
      }

      // URL kontrolü
      if (!this.isSupportedUrl(tab.url)) {
        this.updateStatus('error', this.getUnsupportedUrlMessage(tab.url));
        this.disableToggles();
      return;
    }

      // Content script injection
      await this.injectContentScript(tab.id, tab.url);
      
    } catch (error) {
      console.error('TLX[POPUP] Check tab error:', error);
      this.updateStatus('error', 'Sekme kontrol edilemedi');
    }
  }

  isSupportedUrl(url) {
    try {
      const urlObj = new URL(url);
      return ['http:', 'https:'].includes(urlObj.protocol);
    } catch {
      return false;
    }
  }

  getUnsupportedUrlMessage(url) {
    if (url.startsWith('chrome://')) {
      return 'Chrome:// sayfaları desteklenmez';
    } else if (url.startsWith('file://')) {
      return 'file:// sayfaları desteklenmez';
    } else if (url.startsWith('about:')) {
      return 'about: sayfaları desteklenmez';
        } else {
      return 'Bu sayfa türü desteklenmez';
    }
  }

  async injectContentScript(tabId, url) {
    try {
      this.injectionRetries = 0;
      
      while (this.injectionRetries < this.maxRetries) {
        try {
          // Content script'i inject et
          await chrome.scripting.executeScript({
            target: { tabId, allFrames: false },
            files: ['content.js']
          });

          // PING test et
          const response = await chrome.tabs.sendMessage(tabId, { type: 'PING' });
          
          if (response && response.success) {
            this.updateStatus('success', 'Content script enjekte edildi');
            this.enableToggles();
            return;
          }
          
        } catch (error) {
          console.log(`TLX[POPUP] Injection attempt ${this.injectionRetries + 1} failed:`, error);
        }
        
        this.injectionRetries++;
        
        if (this.injectionRetries < this.maxRetries) {
          this.updateStatus('warning', `Content script yeniden deneniyor... (${this.injectionRetries}/${this.maxRetries})`);
          await this.delay(1000 * this.injectionRetries); // 1s, 2s delays
        }
      }
      
      // Max retries exceeded
      this.updateStatus('error', 'Content script enjekte edilemedi');
      this.disableToggles();
      
    } catch (error) {
      console.error('TLX[POPUP] Injection error:', error);
      this.updateStatus('error', 'Injection hatası');
      this.disableToggles();
    }
  }

  async toggleMode(mode, enabled) {
    try {
      if (!this.currentTab) {
        this.showToast('Aktif sekme bulunamadı', 'error');
      return;
    }

      // Setting'i güncelle
      this.settings[mode] = enabled;
      await chrome.storage.local.set({ [mode]: enabled });

      // Content script'e mesaj gönder
      try {
        const response = await chrome.tabs.sendMessage(this.currentTab.id, {
          type: `TOGGLE_${mode.toUpperCase()}`,
          enabled: enabled
        });

      if (response && response.success) {
          this.showToast(`${mode === 'hoverMode' ? 'Hover' : 'Click'} Mode ${enabled ? 'açıldı' : 'kapatıldı'}`, 'success');
          } else {
          throw new Error('Content script yanıt vermedi');
        }
        
    } catch (error) {
        console.error('TLX[POPUP] Toggle message error:', error);
        this.showToast('Mode değiştirilemedi', 'error');
        
        // Setting'i geri al
        this.settings[mode] = !enabled;
        await chrome.storage.local.set({ [mode]: !enabled });
        this.updateToggleStates();
      }
      
    } catch (error) {
      console.error('TLX[POPUP] Toggle error:', error);
      this.showToast('Mode değiştirilemedi', 'error');
    }
  }

  updateToggleStates() {
    document.getElementById('hoverMode').checked = this.settings.hoverMode;
    document.getElementById('clickMode').checked = this.settings.clickMode;
  }

  enableToggles() {
    document.getElementById('hoverMode').disabled = false;
    document.getElementById('clickMode').disabled = false;
  }

  disableToggles() {
    document.getElementById('hoverMode').disabled = true;
    document.getElementById('clickMode').disabled = true;
  }

  updateStatus(type, message) {
    const statusBanner = document.getElementById('statusBanner');
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');

    // Status dot rengini güncelle
    statusDot.className = 'status-dot';
    if (type === 'success') statusDot.classList.add('success');
    else if (type === 'warning') statusDot.classList.add('warning');
    else if (type === 'error') statusDot.classList.add('error');

    // Status text'i güncelle
    statusText.textContent = message;
  }

  updateLocatorCount() {
    const count = this.settings.jsonRecords.length;
    document.getElementById('locatorCount').textContent = `${count} locator kaydedildi`;
  }

  openDashboard() {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  }

  async downloadJson() {
    try {
      if (this.settings.jsonRecords.length === 0) {
        this.showToast('İndirilecek locator yok', 'warning');
        return;
      }

      const dataStr = JSON.stringify(this.settings.jsonRecords, null, 2);
      const dataBlob = new Blob([dataStr], { type: 'application/json' });
      
      const url = URL.createObjectURL(dataBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `testlocatorx-${new Date().toISOString().split('T')[0]}.json`;
      
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      URL.revokeObjectURL(url);
      
      this.showToast(`${this.settings.jsonRecords.length} locator indirildi`, 'success');
      
    } catch (error) {
      console.error('TLX[POPUP] Download error:', error);
      this.showToast('İndirme hatası', 'error');
    }
  }

  async clearRecords() {
    try {
      await chrome.storage.local.set({ jsonRecords: [] });
      this.settings.jsonRecords = [];
      this.updateLocatorCount();
      this.showToast('Tüm locator\'lar temizlendi', 'success');
    } catch (error) {
      console.error('TLX[POPUP] Clear error:', error);
      this.showToast('Temizleme hatası', 'error');
    }
  }

  showToast(message, type = 'info') {
    // Toast container'ı oluştur
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }

    // Toast element'ini oluştur
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    
    container.appendChild(toast);
    
    // 3 saniye sonra kaldır
    setTimeout(() => {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 3000);
  }
    
  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Popup'ı başlat
document.addEventListener('DOMContentLoaded', () => {
  new TestLocatorXPopup();
});

