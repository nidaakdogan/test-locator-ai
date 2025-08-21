// TestLocatorX Content Script - Temiz Panel (Daralt YOK)
if (typeof TestLocatorXContent === 'undefined') {
class TestLocatorXContent {
  constructor() {
      if (!this.isSupportedPage()) return;
      
    this.panel = null;
    this.currentTarget = null;
    this.hoverMode = false;
    this.clickMode = false;
    this.isPinned = false;
    this.hoverTimeout = null;
      this.closeTimer = null;
      this.isPointerInsidePanel = false;
          this.panelPosition = { x: 0, y: 0 };
    this.isCrossOrigin = false;
        this.locatorHistory = []; // JSON indirme için kayıt listesi
    this.positionUpdateThrottle = null; // Panel konum güncelleme throttle
    this.resizeTimeout = null; // Resize debounce için
    this.toasts = []; // Toast bildirimleri için
    
    this.init();
  }

    isSupportedPage() {
      try {
        const url = window.location.href;
        const protocol = window.location.protocol;
        
        if (url.startsWith('chrome://') || 
            url.startsWith('chrome-extension://') || 
            url.startsWith('about:')) {
          return false;
        }
        
        // Cross-origin iframe kontrolü
        try {
          if (window.top !== window.self) {
            // iframe içindeyiz
            if (window.top.location.origin !== window.location.origin) {
              this.isCrossOrigin = true;
              console.log('[TLX] Cross-origin iframe detected');
            }
          }
        } catch (e) {
          // Cross-origin erişim hatası
          this.isCrossOrigin = true;
          console.log('[TLX] Cross-origin access blocked');
        }
        
        return ['http:', 'https:', 'file:'].includes(protocol);
    } catch (error) {
        return false;
      }
    }

    init() {
      if (window.testLocatorXStatus === 'INJECTED') {
        console.log('TLX[CONTENT] Already initialized, skipping...');
        return;
      }
      
      console.log('TLX[CONTENT] Starting initialization...');
      window.testLocatorXStatus = 'INJECTED';
      this.setupMessageHandlers();
      this.setupEventListeners();
      this.createPanel();
      console.log('TLX[CONTENT] Content script initialized successfully');
    }

  setupMessageHandlers() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      this.handleMessage(message, sender, sendResponse);
      return true;
    });
  }

  async handleMessage(message, sender, sendResponse) {
    try {
      switch (message.type) {
        case 'PING':
          sendResponse({ success: true, status: 'CONNECTED' });
          break;
          
        case 'TOGGLE_HOVERMODE':
          this.hoverMode = message.enabled;
            console.log('[TLX] Hover mode:', this.hoverMode);
          sendResponse({ success: true });
          break;
          
        case 'TOGGLE_CLICKMODE':
          this.clickMode = message.enabled;
            console.log('[TLX] Click mode:', this.clickMode);
          sendResponse({ success: true });
          break;
          
        default:
          sendResponse({ success: false, error: 'Unknown message type' });
      }
    } catch (error) {
      console.error('TLX[CONTENT] Message handling error:', error);
      sendResponse({ success: false, error: error.message });
    }
  }

  setupEventListeners() {
      // Hover mode
      window.addEventListener('pointermove', this.handlePointerMove.bind(this), { passive: true });
      window.addEventListener('pointerout', this.handlePointerOut.bind(this), { passive: true });
      
      // Click mode
    document.addEventListener('click', this.handleClick.bind(this), { capture: true });
    
      // Keyboard
    document.addEventListener('keydown', this.handleKeyDown.bind(this));
    
      // Scroll ve resize (throttle ile)
      window.addEventListener('scroll', this.handleScrollResize.bind(this), { passive: true });
      window.addEventListener('resize', this.handleScrollResize.bind(this), { passive: true });
    }

  isValidTarget(element) {
      if (!element || !element.getBoundingClientRect) return false;
    if (this.panel && this.panel.contains(element)) return false;
    
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    
    return true;
  }

  handlePointerMove(event) {
      if (!this.hoverMode) return;
      
      // Pin ON iken hover tetiklemez
      if (this.isPinned) return;
      
      const elementAtPoint = document.elementFromPoint(event.clientX, event.clientY);
      if (!elementAtPoint) return;
      
      // Panel üzerindeyse hover yapma (ignore region)
      if (this.isPanelElement(elementAtPoint)) {
        this.isPointerInsidePanel = true;
        if (this.closeTimer) {
          clearTimeout(this.closeTimer);
          this.closeTimer = null;
        }
        return;
      }
      
      // Panel dışındayken flag'i temizle
      this.isPointerInsidePanel = false;
      
      if (this.currentTarget === elementAtPoint) return;
      
      console.log('[TLX] Hover candidate:', elementAtPoint.tagName, elementAtPoint.id || '', elementAtPoint.className || '');
      
      if (this.hoverTimeout) clearTimeout(this.hoverTimeout);
      this.hoverTimeout = setTimeout(() => {
        if (this.isValidTarget(elementAtPoint)) {
          console.log('[TLX] Valid target, showing panel...');
          this.currentTarget = elementAtPoint;
          this.showPanel(elementAtPoint);
        }
      }, 120); // Stabil bekleme 120ms
    }

    handlePointerOut(event) {
      if (!this.hoverMode) return;
    
    if (this.hoverTimeout) {
      clearTimeout(this.hoverTimeout);
      this.hoverTimeout = null;
    }
    
      // Panel üzerindeyse kapanma zamanlayıcısı başlatma
      if (this.isPointerInsidePanel) return;
    
      if (this.closeTimer) clearTimeout(this.closeTimer);
      this.closeTimer = setTimeout(() => {
        if (!this.isPinned && !this.isPointerInsidePanel) {
        this.hidePanel();
      }
      }, 200); // Kapanma gecikmesi 200ms
  }

  handleClick(event) {
    if (!this.clickMode) return;
    
    const target = event.target;
      if (!this.isValidTarget(target) || this.isPanelElement(target)) return;
      
      // Pin ON iken yeni tıklama anchor'ı değiştirmez
      if (this.isPinned) return;
      
      this.currentTarget = target;
      this.showPanel(target);
  }

  handleKeyDown(event) {
    if (event.key === 'Escape') {
      // Panel açıksa kapat, yoksa son toast'u kapat
      if (this.panel && this.panel.style.display === 'block') {
        this.hidePanel();
      } else if (this.toasts && this.toasts.length > 0) {
        const lastToast = this.toasts[this.toasts.length - 1];
        this.closeToast(lastToast);
      }
    }
    // Pin toggle: P tuşu
      if (event.key === 'p' || event.key === 'P') {
        this.togglePin();
      }
  }

  handleScrollResize() {
    // Panel görünürse konumunu güncelle
    if (this.panel && this.panel.style.display !== 'none' && this.currentTarget) {
      this.updatePanelPosition();
    }
  }

  createPanel() {
      console.log('TLX[CONTENT] Creating panel...');
      
      // Eğer panel zaten varsa kaldır
      if (this.panel) {
        this.panel.remove();
      }
      
        this.panel = document.createElement('div');
    this.panel.id = 'testlocatorx-panel';
    this.panel.className = 'testlocatorx-panel tlx-isolated-panel';
    
    // CSS çakışmalarını önlemek için ek class'lar
    this.panel.setAttribute('data-tlx-panel', 'true');
    this.panel.setAttribute('data-tlx-version', '3.9.0');
    
    // Panel'i body'ye ekle (başka elementin içinde olmasın)
    document.body.appendChild(this.panel);
    
    // Güçlü panel CSS - Daralma önleyici
    this.panel.style.cssText = `
      position: fixed !important;
      z-index: 2147483647 !important;
      display: none !important;
      visibility: visible !important;
      opacity: 1 !important;
      background: #FFFFFF !important;
      border: 1px solid #E6E8EC !important;
      border-radius: 12px !important;
      width: clamp(360px, 50vw, 560px) !important;
      height: clamp(400px, 80vh, 600px) !important;
      max-height: calc(100vh - 48px) !important;
      box-shadow: 0 16px 48px rgba(0,0,0,0.18) !important;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
      font-size: 14px !important;
      overflow: hidden !important;
      top: 24px !important;
      left: 24px !important;
      transform: none !important;
      transition: none !important;
      animation: none !important;
      box-sizing: border-box !important;
      margin: 0 !important;
      padding: 0 !important;
      resize: none !important;
      min-width: 360px !important;
      max-width: 560px !important;
    `;
      
      // Güzel içerik ekle - CSS izolasyonu ile
      this.panel.innerHTML = `
        ${this.isCrossOrigin ? `
        <div class="cross-origin-warning tlx-warning" style="
          background: #fef3c7 !important;
          border: 1px solid #f59e0b !important;
          border-radius: 8px !important;
          padding: 12px 16px !important;
          margin: 16px !important;
          font-size: 12px !important;
          color: #92400e !important;
          text-align: center !important;
          font-weight: 500 !important;
          box-sizing: border-box !important;
        ">
          ⚠️ Bu çerçevede locator üretimi kısıtlı (Cross-origin iframe)
        </div>
        ` : ''}
        
        <div class="panel-header tlx-header" style="
          background: linear-gradient(135deg, #1e293b 0%, #334155 100%) !important;
          color: white !important;
          padding: 20px !important;
          display: flex !important;
          justify-content: space-between !important;
          align-items: center !important;
          border-radius: 12px 12px 0 0 !important;
          box-sizing: border-box !important;
        ">
          <div class="panel-logo tlx-logo" style="
            display: flex !important;
            align-items: center !important;
            gap: 8px !important;
            font-weight: 600 !important;
            font-size: 18px !important;
            box-sizing: border-box !important;
          ">
            <span>🔍</span>
            <span>TestLocatorX</span>
          </div>
          
          <div class="panel-controls" style="
            display: flex;
            gap: 8px;
            align-items: center;
          ">
            <button class="pin-btn tlx-btn" style="
              width: 36px !important;
              height: 36px !important;
              background: none !important;
              border: none !important;
              color: white !important;
              cursor: pointer !important;
              border-radius: 50% !important;
              display: flex !important;
              align-items: center !important;
              justify-content: center !important;
              font-size: 16px !important;
              transition: background-color 0.2s !important;
              box-sizing: border-box !important;
            " title="Sabitle" onmouseover="this.style.background='rgba(255,255,255,0.1)'" onmouseout="this.style.background='none'">📌</button>
            
            <button class="download-btn tlx-btn" style="
              width: 36px !important;
              height: 36px !important;
              background: none !important;
              border: none !important;
              color: white !important;
              cursor: pointer !important;
              border-radius: 50% !important;
              display: flex !important;
              align-items: center !important;
              justify-content: center !important;
              font-size: 16px !important;
              transition: background-color 0.2s !important;
              box-sizing: border-box !important;
            " title="JSON İndir" onmouseover="this.style.background='rgba(255,255,255,0.1)'" onmouseout="this.style.background='none'">⬇</button>
            
            <button class="close-btn tlx-btn" style="
              width: 36px !important;
              height: 36px !important;
              background: none !important;
              border: none !important;
              color: white !important;
              cursor: pointer !important;
              border-radius: 50% !important;
              display: flex !important;
              align-items: center !important;
              justify-content: center !important;
              font-size: 16px !important;
              transition: background-color 0.2s !important;
              box-sizing: border-box !important;
            " title="Kapat" onmouseover="this.style.background='rgba(255,255,255,0.1)'" onmouseout="this.style.background='none'">✖</button>
          </div>
        </div>
        
        <div class="panel-body tlx-body" style="padding: 12px !important; background: #f8fafc !important; display: flex !important; flex-direction: column !important; height: calc(100% - 80px) !important; box-sizing: border-box !important;">
          <div class="locator-cards tlx-cards" style="display: flex !important; flex-direction: column !important; gap: 8px !important; height: 100% !important; justify-content: space-between !important; box-sizing: border-box !important;">
            <div class="locator-card quick tlx-card" style="
              border: 1px solid #e2e8f0 !important;
              border-radius: 10px !important;
              padding: 12px !important;
              background: #ffffff !important;
              box-shadow: 0 3px 5px rgba(0,0,0,0.05) !important;
              position: relative !important;
              flex: 1 !important;
              min-height: 120px !important;
              box-sizing: border-box !important;
            ">
              <div class="card-header tlx-card-header" style="
                display: flex !important;
                justify-content: space-between !important;
                align-items: center !important;
                margin-bottom: 8px !important;
                box-sizing: border-box !important;
              ">
                <div class="card-title tlx-card-title" style="
                  display: flex !important;
                  align-items: center !important;
                  gap: 6px !important;
                  font-size: 14px !important;
                  font-weight: 600 !important;
                  color: #1e293b !important;
                  box-sizing: border-box !important;
                ">
                  <span style="font-size: 16px !important;">⚡</span>
                  <span>Quick Locator</span>
                </div>
              </div>
              <div class="locator-field" style="
                background: #f8fafc;
                border: 1px solid #e2e8f0;
                border-radius: 6px;
                padding: 8px;
                margin-bottom: 8px;
                min-height: 32px;
                font-family: 'Monaco', 'Menlo', monospace;
                font-size: 12px;
                line-height: 1.3;
                word-break: break-all;
                color: #1e293b;
                position: relative;
              ">
                <span class="placeholder" style="color: #94a3b8; font-style: italic;">Hedef seçin...</span>
                <!-- Eşleşme rozeti buraya gelecek -->
              </div>
              <button class="copy-btn tlx-copy-btn" style="
                padding: 6px 12px !important;
                border: none !important;
                border-radius: 4px !important;
                background: #6b7280 !important;
                color: white !important;
                font-size: 11px !important;
                font-weight: 500 !important;
                cursor: pointer !important;
                transition: background-color 0.2s !important;
                opacity: 1 !important;
                box-sizing: border-box !important;
              " onmouseover="this.style.background='#4b5563'" onmouseout="this.style.background='#6b7280'">Kopyala</button>
            </div>
            
            <div class="locator-card robust tlx-card" style="
              border: 1px solid #e2e8f0 !important;
              border-radius: 10px !important;
              padding: 12px !important;
              background: #ffffff !important;
              box-shadow: 0 3px 5px rgba(0,0,0,0.05) !important;
              position: relative !important;
              flex: 1 !important;
              min-height: 120px !important;
              box-sizing: border-box !important;
            ">
              <div class="card-header tlx-card-header" style="
                display: flex !important;
                justify-content: space-between !important;
                align-items: center !important;
                margin-bottom: 8px !important;
                box-sizing: border-box !important;
              ">
                <div class="card-title tlx-card-title" style="
                  display: flex !important;
                  align-items: center !important;
                  gap: 6px !important;
                  font-size: 14px !important;
                  font-weight: 600 !important;
                  color: #1e293b !important;
                  box-sizing: border-box !important;
                ">
                  <span style="font-size: 16px !important;">🛡️</span>
                  <span>Robust Locator</span>
                </div>
              </div>
              <div class="locator-field" style="
                background: #f8fafc;
                border: 1px solid #e2e8f0;
                border-radius: 6px;
                padding: 8px;
                margin-bottom: 8px;
                min-height: 32px;
                font-family: 'Monaco', 'Menlo', monospace;
                font-size: 12px;
                line-height: 1.3;
                word-break: break-all;
                color: #1e293b;
                position: relative;
              ">
                <span class="placeholder" style="color: #94a3b8; font-style: italic;">Hedef seçin...</span>
                <!-- Eşleşme rozeti buraya gelecek -->
              </div>
              <button class="copy-btn tlx-copy-btn" style="
                padding: 6px 12px !important;
                border: none !important;
                border-radius: 4px !important;
                background: #6b7280 !important;
                color: white !important;
                font-size: 11px !important;
                font-weight: 500 !important;
                cursor: pointer !important;
                transition: background-color 0.2s !important;
                opacity: 1 !important;
                box-sizing: border-box !important;
              ">Kopyala</button>
            </div>
            
            <div class="locator-card ai tlx-card" style="
              border: 1px solid #e2e8f0 !important;
              border-radius: 10px !important;
              padding: 12px !important;
              background: #ffffff !important;
              box-shadow: 0 3px 5px rgba(0,0,0,0.05) !important;
              position: relative !important;
              flex: 1 !important;
              min-height: 120px !important;
              box-sizing: border-box !important;
            ">
              <div class="card-header tlx-card-header" style="
                display: flex !important;
                justify-content: space-between !important;
                align-items: center !important;
                margin-bottom: 8px !important;
                box-sizing: border-box !important;
              ">
                <div class="card-title tlx-card-title" style="
                  display: flex !important;
                  align-items: center !important;
                  gap: 6px !important;
                  font-size: 14px !important;
                  font-weight: 600 !important;
                  color: #1e293b !important;
                  box-sizing: border-box !important;
                ">
                  <span style="font-size: 16px !important;">🤖</span>
                  <span>AI-Healed Locator</span>
                </div>
              </div>
              <div class="locator-field" style="
                background: #f8fafc;
                border: 1px solid #e2e8f0;
                border-radius: 6px;
                padding: 8px;
                margin-bottom: 8px;
                min-height: 32px;
                font-family: 'Monaco', 'Menlo', monospace;
                font-size: 12px;
                line-height: 1.3;
                word-break: break-all;
                color: #1e293b;
                position: relative;
              ">
                <span class="placeholder" style="color: #94a3b0; font-style: italic;">Hedef seçin...</span>
                <!-- Eşleşme rozeti buraya gelecek -->
              </div>
              <button class="copy-btn tlx-copy-btn" style="
                padding: 6px 12px !important;
                border: none !important;
                border-radius: 4px !important;
                background: #6b7280 !important;
                color: white !important;
                font-size: 11px !important;
                font-weight: 500 !important;
                cursor: pointer !important;
                transition: background-color 0.2s !important;
                opacity: 1 !important;
                box-sizing: border-box !important;
              ">Kopyala</button>
            </div>
          </div>
        </div>
      `;
      
      // Body'nin sonuna ekle
      document.body.appendChild(this.panel);
      
      // Panel'e instance referansını ekle
      this.panel.__instance = this;
      
      // Butonlara event listener'ları ekle
      this.setupButtonEventListeners();
      
      console.log('TLX[CONTENT] Panel created');
      console.log('TLX[CONTENT] Panel element:', this.panel);
      console.log('TLX[CONTENT] Panel display:', this.panel.style.display);
      console.log('TLX[CONTENT] Panel position:', this.panel.style.position);
      console.log('TLX[CONTENT] Panel z-index:', this.panel.style.zIndex);
    }

    setupButtonEventListeners() {
      if (!this.panel) return;
      
      // Pin butonu
      const pinBtn = this.panel.querySelector('.pin-btn');
      if (pinBtn) {
        pinBtn.addEventListener('click', () => this.togglePin());
      }
      
      // Download butonu
      const downloadBtn = this.panel.querySelector('.download-btn');
      if (downloadBtn) {
        downloadBtn.addEventListener('click', () => this.downloadLocators());
      }
      
      // Close butonu
      const closeBtn = this.panel.querySelector('.close-btn');
      if (closeBtn) {
        closeBtn.addEventListener('click', () => this.hidePanel());
      }
      
      // Kopyala butonları
      const copyBtns = this.panel.querySelectorAll('.copy-btn');
      copyBtns.forEach(btn => {
        btn.addEventListener('click', () => this.copyLocatorText(btn));
      });
      
      console.log('[TLX] Button event listeners setup completed');
    }

  showPanel(target) {
      if (!target || !this.panel) return;
      
      console.log('[TLX] showPanel called with target:', target);
      
      this.currentTarget = target;
      this.panel.style.display = 'block';
      
      console.log('[TLX] Panel display set to block');
      
      // Basit konumlandırma
      setTimeout(() => {
        this.updatePanelPosition();
        this.generateLocators(target);
        this.updateDownloadButton(); // JSON butonunu güncelle
        
        // Buton durumlarını güncelle
        this.updateJSONExportButtonState();
        
        console.log('[TLX] Panel should be visible now');
      }, 50);
    }

    hidePanel() {
      console.log('[TLX] hidePanel called');
      
      // Timer'ları temizle
      if (this.hoverTimeout) {
        clearTimeout(this.hoverTimeout);
        this.hoverTimeout = null;
      }
      if (this.closeTimer) {
        clearTimeout(this.closeTimer);
        this.closeTimer = null;
      }
      if (this.positionUpdateThrottle) {
        clearTimeout(this.positionUpdateThrottle);
        this.positionUpdateThrottle = null;
      }
      
      if (this.panel) {
        this.panel.style.display = 'none';
        console.log('[TLX] Panel hidden');
      }
      
      this.currentTarget = null;
      console.log('[TLX] Current target cleared');
    }

    updatePanelPosition() {
      if (!this.currentTarget || !this.panel) return;
      
      // Throttle: 16-32ms arası
      if (this.positionUpdateThrottle) return;
      this.positionUpdateThrottle = setTimeout(() => {
        this.positionUpdateThrottle = null;
      }, 16);
      
      const rect = this.currentTarget.getBoundingClientRect();
      const panelRect = this.panel.getBoundingClientRect();
      
      // Panel boyutları (responsive - daralma önleyici)
      const panelWidth = Math.min(560, Math.max(360, window.innerWidth * 0.5));
      const panelHeight = Math.min(600, Math.max(400, window.innerHeight * 0.8));
      
      // Viewport boyutları
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      
      // Güvenli alan (iOS notch, Android bars, reklam alanları için)
      const margin = 24;
      const offset = 16;
      const safeBottom = 48; // Alt reklam/çubuk için
      
      // Akıllı konumlandırma algoritması
      let x, y;
      let position = 'unknown';
      
      // 1. Üst (anchor'ın üstünde) - Öncelik 1
      if (rect.top - panelHeight - offset >= margin) {
        x = rect.left;
        y = rect.top - panelHeight - offset;
        position = 'top';
      }
      // 2. Alt (anchor'ın altında) - Öncelik 2 (güvenli alt alan ile)
      else if (rect.bottom + offset + panelHeight <= viewportHeight - safeBottom) {
        x = rect.left;
        y = rect.bottom + offset;
        position = 'bottom';
      }
      // 3. Sağ (anchor'ın sağında) - Öncelik 3
      else if (rect.right + offset + panelWidth <= viewportWidth - margin) {
        x = rect.right + offset;
        y = rect.top;
        position = 'right';
      }
      // 4. Sol (anchor'ın solunda) - Öncelik 4
      else if (rect.left - panelWidth - offset >= margin) {
        x = rect.left - panelWidth - offset;
        y = rect.top;
        position = 'left';
      }
      // 5. Sağ-üst köşe (fallback)
      else if (viewportWidth - panelWidth - margin >= margin) {
        x = viewportWidth - panelWidth - margin;
        y = margin;
        position = 'top-right-fallback';
      }
      // 6. Sol-üst köşe (fallback)
      else if (panelWidth + margin <= viewportWidth - margin) {
        x = margin;
        y = margin;
        position = 'top-left-fallback';
      }
      // 7. Merkez (son çare)
      else {
        x = (viewportWidth - panelWidth) / 2;
        y = (viewportHeight - panelHeight) / 2;
        position = 'center-fallback';
      }
      
      // X koordinatı düzeltme (sağa taşma kontrolü)
      if (x + panelWidth > viewportWidth - margin) {
        x = viewportWidth - panelWidth - margin;
      }
      if (x < margin) {
        x = margin;
      }
      
      // Y koordinatı düzeltme (alta taşma kontrolü - güvenli alt alan ile)
      if (y + panelHeight > viewportHeight - safeBottom) {
        y = viewportHeight - panelHeight - safeBottom;
      }
      if (y < margin) {
        y = margin;
      }
      
      // Final clamp kontrolü - daralma önleyici
      x = Math.max(margin, Math.min(x, viewportWidth - panelWidth - margin));
      y = Math.max(margin, Math.min(y, viewportHeight - panelHeight - safeBottom));
      
      // Konum güncellemesi: Yalnız transform (layout shift yok)
      this.panel.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      this.panelPosition = { x, y };
      
      // Panel boyutlarını güncelle (responsive)
      this.panel.style.width = panelWidth + 'px';
      this.panel.style.height = panelHeight + 'px';
      
      console.log(`[TLX] Panel positioned at: (${x}, ${y}) - ${position} - viewport: ${viewportWidth}x${viewportHeight} - size: ${panelWidth}x${panelHeight}`);
      
      // Scroll ve resize event'lerini ekle (bir kez)
      if (!this.panelEventsAdded) {
        this.addPanelEvents();
        this.panelEventsAdded = true;
      }
    }
    
    // Panel event'lerini ekle - Daralma önleyici
    addPanelEvents() {
      // Scroll event'i
      window.addEventListener('scroll', () => {
        if (this.panel && this.currentTarget) {
          this.updatePanelPosition();
        }
      }, { passive: true });
      
      // Resize event'i - Daralma önleyici
      window.addEventListener('resize', () => {
        if (this.panel && this.currentTarget) {
          // Debounce resize
          clearTimeout(this.resizeTimeout);
          this.resizeTimeout = setTimeout(() => {
            this.updatePanelPosition();
          }, 100);
        }
      }, { passive: true });
      
      // Orientation change event'i (mobil) - Daralma önleyici
      window.addEventListener('orientationchange', () => {
        if (this.panel && this.currentTarget) {
          setTimeout(() => {
            this.updatePanelPosition();
          }, 300);
        }
      });
      
      console.log('[TLX] Panel events added (scroll, resize, orientation) - Daralma önleyici');
    }

    generateLocators(target) {
      const quick = this.generateQuickLocator(target);
      const robust = this.generateRobustLocator(target);
      const ai = this.generateAILocator(target);
      
      // Duplicate locator kontrolü
      this.checkDuplicateLocators(quick, robust, ai);
      
      this.updateLocatorCard('quick', quick);
      this.updateLocatorCard('robust', robust);
      this.updateLocatorCard('ai', ai);
      
      // Buton durumlarını güncelle
      this.updateJSONExportButtonState();
    }

    checkDuplicateLocators(quick, robust, ai) {
      const selectors = [quick.selector, robust.selector, ai.selector];
      const duplicates = {};
      
      // Her selector'ın kaç kez tekrar ettiğini say
      selectors.forEach((selector, index) => {
        if (!duplicates[selector]) {
          duplicates[selector] = [];
        }
        duplicates[selector].push(index);
      });
      
      // Duplicate olanları işaretle
      Object.keys(duplicates).forEach(selector => {
        if (duplicates[selector].length > 1) {
          duplicates[selector].forEach(index => {
            const type = ['quick', 'robust', 'ai'][index];
            const locator = [quick, robust, ai][index];
            locator.isDuplicate = true;
            locator.duplicateWarning = `⚠ Bu locator diğer yöntemle aynı`;
          });
        }
      });
    }

    generateQuickLocator(target) {
      try {
        console.log('[TLX] generateQuickLocator called for:', target);
        
      // Quick: En basit, tek attribute öncelikli
      let selector = '';
      let strategy = '';
      
      // 1. data-testid (en güvenilir)
      if (target.getAttribute('data-testid')) {
        selector = `[data-testid="${target.getAttribute('data-testid')}"]`;
        strategy = 'data-testid';
      }
      // 2. data-qa
      else if (target.getAttribute('data-qa')) {
        selector = `[data-qa="${target.getAttribute('data-qa')}"]`;
        strategy = 'data-qa';
      }
      // 3. ID (temiz olan)
      else if (target.id && !this.isAutoGeneratedId(target.id)) {
        selector = `#${target.id}`;
        strategy = 'id';
      }
      // 4. name
      else if (target.name) {
        selector = `[name="${target.name}"]`;
        strategy = 'name';
      }
      // 5. role + aria-label
      else if (target.getAttribute('role') && target.getAttribute('aria-label')) {
        selector = `[role="${target.getAttribute('role')}"][aria-label="${target.getAttribute('aria-label')}"]`;
        strategy = 'role+aria';
      }
      // 6. placeholder
      else if (target.getAttribute('placeholder')) {
        selector = `[placeholder="${target.getAttribute('placeholder')}"]`;
        strategy = 'placeholder';
      }
      // 7. Fallback: tag + class (sayısal olmayan)
      else if (target.className) {
        const classes = target.className.split(' ').filter(c => c && !this.isNumericClass(c) && c.length > 2);
        if (classes.length > 0) {
          selector = `${target.tagName.toLowerCase()}.${classes.join('.')}`;
          strategy = 'tag+class';
        }
      }
      
      // 8. Son çare: nth-child (ceza uygulanır)
      if (!selector) {
        selector = this.getNthChildSelector(target);
        strategy = 'nth-child';
      }
      
      const matches = this.getSelectorMatches(selector);
      const score = this.calculateQuickScore(matches, strategy);
        
        console.log('[TLX] Quick locator generated:', { selector, strategy, matches, score });
      
      return { 
        selector: selector, 
          confidence: score, // Yeni sistemde score direkt confidence
        matches: matches,
        score: score,
        strategy: strategy
      };
      } catch (error) {
        console.error('[TLX] Quick locator generation error:', error);
        return {
          selector: target.tagName.toLowerCase(),
          confidence: 0,
          matches: 0,
          score: 0,
          strategy: 'error'
        };
      }
    }

    generateRobustLocator(target) {
      try {
        console.log('[TLX] generateRobustLocator called for:', target);
        
      // Robust: Çoklu attribute + parent context
      let selector = '';
      let strategy = '';
      const attributes = [];
      
      // Attribute toplama
      if (target.getAttribute('data-testid')) attributes.push(`[data-testid="${target.getAttribute('data-testid')}"]`);
      if (target.getAttribute('data-qa')) attributes.push(`[data-qa="${target.getAttribute('data-qa')}"]`);
      if (target.id && !this.isAutoGeneratedId(target.id)) attributes.push(`#${target.id}`);
      if (target.name) attributes.push(`[name="${target.name}"]`);
      if (target.getAttribute('type')) attributes.push(`[type="${target.getAttribute('type')}"]`);
      if (target.getAttribute('role')) attributes.push(`[role="${target.getAttribute('role')}"]`);
      
      // 1. Çoklu attribute kombinasyonu
      if (attributes.length >= 2) {
        selector = `${target.tagName.toLowerCase()}${attributes.slice(0, 2).join('')}`;
        strategy = 'multi-attr';
      }
      // 2. Tek attribute + parent context
      else if (attributes.length === 1) {
        const parent = this.getStableParent(target);
        if (parent) {
          selector = `${parent} > ${target.tagName.toLowerCase()}${attributes[0]}`;
          strategy = 'parent+attr';
        } else {
          selector = `${target.tagName.toLowerCase()}${attributes[0]}`;
          strategy = 'single-attr';
        }
      }
      // 3. Parent context + tag
      else {
        const parent = this.getStableParent(target);
        if (parent) {
          selector = `${parent} > ${target.tagName.toLowerCase()}`;
          strategy = 'parent+tag';
        } else {
          selector = target.tagName.toLowerCase();
          strategy = 'tag-only';
        }
      }
      
      const matches = this.getSelectorMatches(selector);
      const score = this.calculateRobustScore(matches, strategy, attributes.length);
        
        console.log('[TLX] Robust locator generated:', { selector, strategy, matches, score });
      
      return { 
        selector: selector, 
          confidence: score, // Yeni sistemde score direkt confidence
        matches: matches,
        score: score,
        strategy: strategy
      };
      } catch (error) {
        console.error('[TLX] Robust locator generation error:', error);
        return {
          selector: target.tagName.toLowerCase(),
          confidence: 0,
          matches: 0,
          score: 0,
          strategy: 'error'
        };
      }
    }

    generateAILocator(target) {
      try {
        console.log('[TLX] AI-Healed Locator generation started for:', target);
        
        // AI-Healed: Güçlendirilmiş selector üretimi (tekillik odaklı)
        
        // 1. Öncelikli selector'ları dene (tekillik kontrolü ile)
        const prioritySelectors = this.generatePrioritySelectors(target);
        
        // 2. Her selector için tekillik kontrolü
        for (const selectorInfo of prioritySelectors) {
          const matches = this.getSelectorMatches(selectorInfo.selector);
          selectorInfo.matches = matches;
          
          // Tek eşleşme bulunduysa kullan
          if (matches === 1) {
            const score = this.calculateAIScore(matches, selectorInfo.strategy);
            return {
              selector: selectorInfo.selector,
              matches: matches,
              score: score,
              confidence: score,
              riskLevel: this.calculateAIRiskLevel(score),
              strategy: selectorInfo.strategy,
              explanation: selectorInfo.explanation,
              totalCandidates: prioritySelectors.length
            };
          }
        }
        
        // 3. Tek eşleşme bulunamadıysa en iyi adayı seç
        const bestSelector = prioritySelectors.reduce((best, current) => {
          if (current.matches < best.matches) return current;
          if (current.matches === best.matches && current.priority < best.priority) return current;
          return best;
        });
        
        const score = this.calculateAIScore(bestSelector.matches, bestSelector.strategy);
        
        const result = {
          selector: bestSelector.selector,
          matches: bestSelector.matches,
          score: score,
          confidence: score,
          riskLevel: this.calculateAIRiskLevel(score),
          strategy: bestSelector.strategy,
          explanation: bestSelector.explanation,
          totalCandidates: prioritySelectors.length
        };
        
        console.log('[TLX] AI-Healed result:', result);
        return result;
      } catch (error) {
        console.error('[TLX] AI-Healed locator generation error:', error);
        
        // Fallback: Basit selector üret
        const fallbackSelector = `${target.tagName.toLowerCase()}`;
        const matches = this.getSelectorMatches(fallbackSelector);
        
        return {
          selector: fallbackSelector,
          matches: matches,
          score: 20, // Tag-only için düşük skor
          confidence: 20,
          riskLevel: this.calculateAIRiskLevel(20),
          strategy: 'fallback',
          explanation: 'AI analizi başarısız - basit selector kullanıldı',
          totalCandidates: 0
        };
      }
    }

    // Metin kaynaklarını topla
    collectTextSources(target) {
      const sources = {};
      
      // Ana metin kaynakları
      if (target.innerText) sources.innerText = target.innerText.trim();
      if (target.getAttribute('aria-label')) sources.ariaLabel = target.getAttribute('aria-label');
      if (target.getAttribute('title')) sources.title = target.getAttribute('title');
      if (target.getAttribute('alt')) sources.alt = target.getAttribute('alt');
      if (target.getAttribute('aria-labelledby')) sources.ariaLabelledby = target.getAttribute('aria-labelledby');
      if (target.getAttribute('aria-describedby')) sources.ariaDescribedby = target.getAttribute('aria-describedby');
      
      // Placeholder (input için)
      if (target.getAttribute('placeholder')) sources.placeholder = target.getAttribute('placeholder');
      
      // Label-for eşleşmesi
      if (target.id) {
        const label = document.querySelector(`label[for="${target.id}"]`);
        if (label) sources.labelFor = label.textContent.trim();
      }
      
      return sources;
    }

    // Metin normalizasyonu
    normalizeTexts(sources) {
      const normalized = {};
      
      for (const [key, text] of Object.entries(sources)) {
        if (!text) continue;
        
        let normalizedText = text
          .toLowerCase()
          .replace(/[İı]/g, 'i') // Türkçe karakterler
          .replace(/[çÇ]/g, 'c')
          .replace(/[ğĞ]/g, 'g')
          .replace(/[öÖ]/g, 'o')
          .replace(/[şŞ]/g, 's')
          .replace(/[üÜ]/g, 'u')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '') // Aksanları kaldır
          .replace(/\s+/g, ' ') // Fazla boşlukları temizle
          .replace(/[^\w\s]/g, '') // Punktuasyon kaldır
          .trim();
        
        normalized[key] = normalizedText;
      }
      
      return normalized;
    }

    // AI adayları üret
    generateAICandidates(target, normalizedTexts) {
      try {
        const candidates = [];
        
        // 1. Rol/Tip sinyali tabanlı
        if (target.getAttribute('role') === 'button' || target.tagName === 'BUTTON') {
          candidates.push({
            type: 'role-button',
            selector: this.generateRoleBasedSelector(target),
            strategy: 'role-based',
            priority: 1,
            text: target.innerText || target.getAttribute('aria-label') || '',
            matches: 0
          });
        }
        
        // 2. Görünürlük ve tıklanabilirlik
        if (this.isVisibleAndClickable(target)) {
          candidates.push({
            type: 'visible-clickable',
            selector: this.generateVisibleSelector(target),
            strategy: 'visibility-based',
            priority: 2,
            text: target.innerText || target.getAttribute('aria-label') || '',
            matches: 0
          });
        }
        
        // 3. Yakın çevre bağlamı
        const contextCandidate = this.generateContextSelector(target, normalizedTexts);
        if (contextCandidate) {
          candidates.push(contextCandidate);
        }
        
        // 4. Attribute isabeti
        const attributeCandidate = this.generateAttributeSelector(target, normalizedTexts);
        if (attributeCandidate) {
          candidates.push(attributeCandidate);
        }
        
        // Eğer hiç aday yoksa, basit fallback
        if (candidates.length === 0) {
          candidates.push({
            type: 'fallback',
            selector: target.tagName.toLowerCase(),
            strategy: 'fallback',
            priority: 10,
            text: target.innerText || '',
            matches: 0
          });
        }
        
        // Her aday için matches hesapla
        candidates.forEach(candidate => {
          try {
            candidate.matches = this.getSelectorMatches(candidate.selector);
          } catch (e) {
            candidate.matches = 0;
          }
        });
        
        return candidates;
      } catch (error) {
        console.error('[TLX] AI candidates generation error:', error);
        return [{
          type: 'error',
          selector: target.tagName.toLowerCase(),
          strategy: 'error',
          priority: 999,
          text: '',
          matches: 0
        }];
      }
    }

    // AI aday skoru hesapla (0-100)
    calculateAICandidateScore(candidate, normalizedTexts) {
      try {
        let score = 0;
        
        // 1. Metin benzerliği (fuzzy) - 40 puan
        const textScore = this.calculateTextSimilarity(candidate, normalizedTexts);
        score += textScore * 0.4;
        
        // 2. Attribute isabeti - 25 puan
        const attrScore = this.calculateAttributeScore(candidate);
        score += attrScore * 0.25;
        
        // 3. Rol uyumu - 15 puan
        const roleScore = this.calculateRoleScore(candidate);
        score += roleScore * 0.15;
        
        // 4. Tekillik - 10 puan
        const uniquenessScore = this.calculateUniquenessScore(candidate);
        score += uniquenessScore * 0.1;
        
        // 5. Yakın bağlam - 10 puan
        const contextScore = this.calculateContextScore(candidate);
        score += contextScore * 0.1;
        
        // Kara liste kontrolü
        if (this.isBlacklistedSelector(candidate.selector)) {
          score *= 0.5; // %50 ceza
        }
        
        return Math.round(Math.max(0, Math.min(100, score)));
      } catch (error) {
        console.error('[TLX] AI candidate score calculation error:', error);
        return 50; // Hata durumunda varsayılan skor
      }
    }

    // AI güven seviyesi hesapla (yeni sistem)
    calculateAIRiskLevel(score) {
      if (score >= 80) return 'Yüksek Güven';
      if (score >= 55) return 'Orta Güven';
      return 'Düşük Güven';
    }

    // AI açıklama üret
    generateAIExplanation(candidate, normalizedTexts) {
      const parts = [];
      
      // Metin benzerliği
      const textScore = this.calculateTextSimilarity(candidate, normalizedTexts);
      if (textScore > 0) {
        parts.push(`Metin benzerliği %${Math.round(textScore * 100)}`);
      }
      
      // Rol bilgisi
      if (candidate.strategy === 'role-based') {
        parts.push('role=button');
      }
      
      // Attribute eşleşmesi
      if (candidate.selector.includes('aria-label')) {
        parts.push('aria-label eşleşti');
      }
      
      return parts.join('; ') || 'AI analizi tamamlandı';
    }

    // Eski skor hesaplama metodu kaldırıldı - yeni algoritmalar kullanılıyor

    // Eski skor hesaplama metodları kaldırıldı - yeni algoritmalar kullanılıyor

    getConfidenceFromScore(score) {
      if (score >= 0.80) return 'YÜKSEK';
      if (score >= 0.55) return 'ORTA';
      return 'DÜŞÜK';
    }
    


    getSelectorMatches(selector) {
      try {
        return document.querySelectorAll(selector).length;
      } catch (e) {
        return 0;
      }
    }

    isAutoGeneratedId(id) {
      // UUID, hash, sayı bloğu kontrolü
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
             /^[a-f0-9]{8,}$/i.test(id) ||
             /^\d+$/.test(id) ||
             /^[a-z]+[0-9]+$/i.test(id);
    }

    isNumericClass(className) {
      return /[0-9]/.test(className) || className.length <= 2;
    }

    isDynamicText(text) {
      // Dinamik metin kalıpları
      return /\d{4}-\d{2}-\d{2}/.test(text) ||  // Tarih
             /\d{2}:\d{2}:\d{2}/.test(text) ||  // Saat
             /\$\d+/.test(text) ||               // Para
             /^\d+$/.test(text);                 // Sadece sayı
    }

    requiresNthChild(target) {
      // nth-child gerekip gerekmediği kontrolü
      const parent = target.parentElement;
      if (!parent) return false;
      
      const siblings = Array.from(parent.children).filter(child => 
        child.tagName === target.tagName
      );
      
      return siblings.length > 1;
    }

    getNthChildSelector(target) {
      const parent = target.parentElement;
      if (!parent) return target.tagName.toLowerCase();
      
      const siblings = Array.from(parent.children);
      const index = siblings.indexOf(target) + 1;
      
      return `${parent.tagName.toLowerCase()}:nth-child(${index})`;
    }

    getStableParent(target) {
      let current = target.parentElement;
      const stableSelectors = ['form', 'nav', 'header', 'section', 'main', 'article', 'aside', 'ul', 'li'];
      
      while (current && current !== document.body) {
        if (current.id && !this.isAutoGeneratedId(current.id)) {
          return `#${current.id}`;
        }
        
        if (stableSelectors.includes(current.tagName.toLowerCase())) {
          return current.tagName.toLowerCase();
        }
        
        if (current.getAttribute('data-testid') || current.getAttribute('data-qa')) {
          const attr = current.getAttribute('data-testid') || current.getAttribute('data-qa');
          return `[data-testid="${attr}"]`;
        }
        
        // label[for] kontrolü
        if (current.tagName.toLowerCase() === 'label' && current.getAttribute('for')) {
          const forId = current.getAttribute('for');
          if (forId && target.id === forId) {
            return `label[for="${forId}"]`;
          }
        }
        
        current = current.parentElement;
      }
      
      return null;
    }

    generateElementSignature(target) {
      // Element imza vektörü
      return {
        tag: target.tagName.toLowerCase(),
        id: target.id || null,
        name: target.name || null,
        'data-testid': target.getAttribute('data-testid') || null,
        'data-qa': target.getAttribute('data-qa') || null,
        role: target.getAttribute('role') || null,
        'aria-label': target.getAttribute('aria-label') || null,
        type: target.getAttribute('type') || null,
        classes: target.className ? target.className.split(' ').filter(c => c) : [],
        text: (target.innerText || target.textContent || '').trim().substring(0, 50),
        parent: this.getStableParent(target)
      };
    }

    calculateSimilarityScore(target, signature) {
      // Basit benzerlik skoru (0-1)
      let score = 0;
      let total = 0;
      
      // Tag eşleşmesi
      if (signature.tag === target.tagName.toLowerCase()) {
        score += 0.2;
      }
      total += 0.2;
      
      // ID eşleşmesi
      if (signature.id && target.id === signature.id) {
        score += 0.3;
      }
      total += 0.3;
      
      // Name eşleşmesi
      if (signature.name && target.name === signature.name) {
        score += 0.2;
      }
      total += 0.2;
      
      // Class benzerliği
      if (signature.classes.length > 0) {
        const commonClasses = signature.classes.filter(c => 
          target.className && target.className.includes(c)
        );
        score += (commonClasses.length / signature.classes.length) * 0.2;
      }
      total += 0.2;
      
      // Text benzerliği
      if (signature.text && target.innerText) {
        const currentText = target.innerText.trim().substring(0, 50);
        if (currentText === signature.text) {
          score += 0.1;
        }
      }
      total += 0.1;
      
      return total > 0 ? score / total : 0;
    }

    generateAISelector(target, signature) {
      // AI selector üretimi - signature'a dayalı
      if (signature.id) return `#${signature.id}`;
      if (signature['data-testid']) return `[data-testid="${signature['data-testid']}"]`;
      if (signature.name) return `[name="${signature.name}"]`;
      
      // Fallback: robust selector
      return this.generateRobustLocator(target).selector;
    }

    updateLocatorCard(type, locatorData) {
      if (!this.panel) return;
      
      const card = this.panel.querySelector(`.${type}`);
      if (!card) return;
      
      const field = card.querySelector('.locator-field');
      const badge = card.querySelector('.confidence-badge');
      const copyBtn = card.querySelector('.copy-btn');
      
      if (field) {
        // Placeholder'ı kaldır ve locator'ı ekle
        field.innerHTML = `<span class="valid-locator">${locatorData.selector}</span>`;
      }
      
      // Confidence badge kaldırıldı
      
      // Cross-origin kontrolü kaldırıldı (test için)
      
      // Buton durumunu eşleşme sayısına göre ayarla
      if (copyBtn) {
        console.log(`[TLX] ${type} card - matches:`, locatorData.matches, 'selector:', locatorData.selector);
        
        if (locatorData.matches === 1) {
          // Tek eşleşme: Aktif
          copyBtn.disabled = false;
          copyBtn.style.opacity = '1';
          copyBtn.style.cursor = 'pointer';
          copyBtn.title = 'Locator\'ı panoya kopyala';
          console.log(`[TLX] ${type} card - button enabled`);
        } else if (locatorData.matches > 1) {
          // Çoklu eşleşme: Pasif
          copyBtn.disabled = true;
          copyBtn.style.opacity = '0.5';
          copyBtn.style.cursor = 'not-allowed';
          copyBtn.title = `${locatorData.matches} öğe eşleşiyor - kopyalama devre dışı`;
          console.log(`[TLX] ${type} card - button disabled (multiple matches)`);
        } else {
          // Sıfır eşleşme: Pasif
          copyBtn.disabled = true;
          copyBtn.style.opacity = '0.5';
          copyBtn.style.cursor = 'not-allowed';
          copyBtn.title = 'Hiç eşleşme yok - kopyalama devre dışı';
          console.log(`[TLX] ${type} card - button disabled (no matches)`);
        }
      }
      
      // Duplicate locator uyarısı kaldırıldı
      console.log('[TLX] Duplicate check:', locatorData.isDuplicate ? 'Duplicate found' : 'No duplicate');
      
      // Eşleşme rozeti ekle (yeni sistem - sağ alt köşede)
      this.addMatchBadge(card, locatorData.matches);
      
      // Risk rozeti kaldırıldı
    }

    addWarningMessage(card, message) {
      // Uyarı mesajları kaldırıldı - sadece console'a log
      console.log('[TLX] Warning:', message);
    }

    removeWarningMessage(card) {
      // Uyarı mesajları kaldırıldı
      console.log('[TLX] Warning message removal requested');
    }

    getConfidenceClass(confidence) {
      if (confidence === 'YÜKSEK') return 'high';
      if (confidence === 'ORTA') return 'medium';
      return 'low';
    }

    updateTargetInfo(target) {
      if (!this.panel) return;
      
      const targetInfo = this.panel.querySelector('.target-info');
      if (targetInfo) {
        const tag = target.tagName.toLowerCase();
        const id = target.id ? `#${target.id}` : '';
        const classes = target.className ? `.${target.className.split(' ').filter(c => c).join('.')}` : '';
        
        targetInfo.innerHTML = `<span>${tag}${id}${classes}</span>`;
      }
    }

    copyLocator(type) {
      if (!this.panel) return;
      
      const card = this.panel.querySelector(`.${type}`);
    if (!card) return;
    
    const field = card.querySelector('.locator-field');
      if (!field) return;
      
      const text = field.textContent;
      
      navigator.clipboard.writeText(text).then(() => {
        console.log('Locator kopyalandı:', text);
      }).catch(err => {
        console.error('Kopyalama hatası:', err);
      });
    }

    // Eksik yardımcı metodlar
    isSemanticElement(target) {
      const semanticTags = ['button', 'input', 'select', 'textarea', 'label', 'img', 'a'];
      return semanticTags.includes(target.tagName.toLowerCase());
    }

    generateSemanticSelector(target) {
      const tag = target.tagName.toLowerCase();
      
      if (tag === 'button') {
        if (target.getAttribute('aria-label')) {
          return `button[aria-label="${target.getAttribute('aria-label')}"]`;
        }
        if (target.innerText && target.innerText.trim().length <= 20) {
          return `button:contains("${target.innerText.trim()}")`;
        }
      }
      
      if (tag === 'input') {
        if (target.getAttribute('placeholder')) {
          return `input[placeholder="${target.getAttribute('placeholder')}"]`;
        }
        if (target.getAttribute('type')) {
          return `input[type="${target.getAttribute('type')}"]`;
        }
      }
      
      if (tag === 'a') {
        if (target.getAttribute('href')) {
          return `a[href="${target.getAttribute('href')}"]`;
        }
        if (target.innerText && target.innerText.trim().length <= 30) {
          return `a:contains("${target.innerText.trim()}")`;
        }
      }
      
      return null;
    }

    generateTextSelector(target) {
      const text = target.innerText || target.textContent || '';
      const normalized = text.trim().replace(/\s+/g, ' ').substring(0, 50);
      
      if (normalized.length > 0 && normalized.length <= 30 && !this.isDynamicText(normalized)) {
        return `${target.tagName.toLowerCase()}:contains("${normalized}")`;
      }
      
      return null;
    }

    isFormElement(target) {
      const formTags = ['input', 'select', 'textarea', 'button'];
      return formTags.includes(target.tagName.toLowerCase());
    }

    generateFormSelector(target) {
      // label[for] kontrolü
      if (target.id) {
        const label = document.querySelector(`label[for="${target.id}"]`);
        if (label && label.innerText) {
          return `label:contains("${label.innerText.trim()}") + ${target.tagName.toLowerCase()}`;
        }
      }
      
      // fieldset > legend kontrolü
      const fieldset = target.closest('fieldset');
      if (fieldset) {
        const legend = fieldset.querySelector('legend');
        if (legend && legend.innerText) {
          return `fieldset:contains("${legend.innerText.trim()}") ${target.tagName.toLowerCase()}`;
        }
      }
      
      return null;
    }

    generateSiblingSelector(target) {
      const parent = target.parentElement;
      if (!parent) return null;
      
      const siblings = Array.from(parent.children);
      const index = siblings.indexOf(target);
      
      // Önceki sibling kontrolü
      if (index > 0) {
        const prevSibling = siblings[index - 1];
        if (prevSibling.innerText && prevSibling.innerText.trim().length <= 20) {
          return `${prevSibling.tagName.toLowerCase()}:contains("${prevSibling.innerText.trim()}") + ${target.tagName.toLowerCase()}`;
        }
      }
      
      // Sonraki sibling kontrolü
      if (index < siblings.indexOf(target) + 1) {
        const nextSibling = siblings[index + 1];
        if (nextSibling.innerText && nextSibling.innerText.trim().length <= 20) {
          return `${target.tagName.toLowerCase()} + ${nextSibling.innerText.trim()}`;
        }
      }
      
      return null;
    }

    // Eksik yardımcı metodlar
    isSemanticElement(target) {
      const semanticTags = ['button', 'input', 'select', 'textarea', 'label', 'img', 'a'];
      return semanticTags.includes(target.tagName.toLowerCase());
    }

    generateSemanticSelector(target) {
      const tag = target.tagName.toLowerCase();
      
      if (tag === 'button') {
        if (target.getAttribute('aria-label')) {
          return `button[aria-label="${target.getAttribute('aria-label')}"]`;
        }
        if (target.innerText && target.innerText.trim().length <= 20) {
          return `button:contains("${target.innerText.trim()}")`;
        }
      }
      
      if (tag === 'input') {
        if (target.getAttribute('placeholder')) {
          return `input[placeholder="${target.getAttribute('placeholder')}"]`;
        }
        if (target.getAttribute('type')) {
          return `input[type="${target.getAttribute('type')}"]`;
        }
      }
      
      if (tag === 'a') {
        if (target.getAttribute('href')) {
          return `a[href="${target.getAttribute('href')}"]`;
        }
        if (target.innerText && target.innerText.trim().length <= 30) {
          return `a:contains("${target.innerText.trim()}")`;
        }
      }
      
      return null;
    }

    generateTextSelector(target) {
      const text = target.innerText || target.textContent || '';
      const normalized = text.trim().replace(/\s+/g, ' ').substring(0, 50);
      
      if (normalized.length > 0 && normalized.length <= 30 && !this.isDynamicText(normalized)) {
        return `${target.tagName.toLowerCase()}:contains("${normalized}")`;
      }
      
      return null;
    }

    isFormElement(target) {
      const formTags = ['input', 'select', 'textarea', 'button'];
      return formTags.includes(target.tagName.toLowerCase());
    }

    generateFormSelector(target) {
      // label[for] kontrolü
      if (target.id) {
        const label = document.querySelector(`label[for="${target.id}"]`);
        if (label && label.innerText) {
          return `label:contains("${label.innerText.trim()}") + ${target.tagName.toLowerCase()}`;
        }
      }
      
      // fieldset > legend kontrolü
      const fieldset = target.closest('fieldset');
      if (fieldset) {
        const legend = fieldset.querySelector('legend');
        if (legend && legend.innerText) {
          return `fieldset:contains("${legend.innerText.trim()}") ${target.tagName.toLowerCase()}`;
        }
      }
      
      return null;
    }

    isPanelElement(element) {
      if (!this.panel || !element) return false;
      
      // Panel'in kendisi mi?
      if (element === this.panel) return true;
      
      // Panel içinde mi?
      if (this.panel.contains(element)) return true;
      
      // Panel'in Shadow root'u mu?
      if (element.getRootNode && element.getRootNode() === this.panel.shadowRoot) return true;
      
      return false;
  }

  togglePin() {
      console.log('[TLX] togglePin called, current state:', this.isPinned);
      
    this.isPinned = !this.isPinned;
    this.updatePanelPinState();
    
    if (this.isPinned) {
        // Pin ON: Mevcut konumu kaydet
      const rect = this.panel.getBoundingClientRect();
        this.panelPosition = { x: rect.left, y: rect.top };
        console.log('[TLX] Panel pinned at:', this.panelPosition);
      } else {
        // Pin OFF: Anchor'a göre yeniden konumlandır
        if (this.currentTarget) {
          this.updatePanelPosition();
        }
      }
      
      console.log('[TLX] Pin state updated to:', this.isPinned);
  }

  updatePanelPinState() {
      if (!this.panel) return;
      
      const pinBtn = this.panel.querySelector('.pin-btn');
    if (pinBtn) {
        pinBtn.classList.toggle('active', this.isPinned);
        pinBtn.innerHTML = this.isPinned ? '📌' : '📍';
        pinBtn.title = this.isPinned ? 'Pin Kapat' : 'Pin Aç';
      }
      
      // Pin ON iken header'ı sürüklenebilir yap
      const header = this.panel.querySelector('.panel-header');
      if (header) {
        header.style.cursor = this.isPinned ? 'move' : 'default';
        if (this.isPinned) {
          header.addEventListener('mousedown', this.handleDragStart.bind(this));
        } else {
          header.removeEventListener('mousedown', this.handleDragStart.bind(this));
        }
    }
  }

    downloadLocators() {
      console.log('[TLX] Download locators clicked');
      
      // Buton her zaman çalışabilir, içerik kontrolü yapılsın
      console.log('[TLX] Download button clicked, checking content...');
      
      try {
        // Bundle ID oluştur (3'lü set için)
        this.createBundleForJSONExport();
        
        // Element imzası oluştur
        const elementHint = this.generateElementHint(this.currentTarget || document.body);
        
        // 3'lü locator seti oluştur
        const quick = this.generateQuickLocator(this.currentTarget || document.body);
        const robust = this.generateRobustLocator(this.currentTarget || document.body);
        const ai = this.generateAILocator(this.currentTarget || document.body);
        
        // Locator'lar hazır mı kontrol et
        if (!quick.selector || !robust.selector || !ai.selector) {
          this.showToast('Locator\'lar henüz hazır değil, bekleyin...', 'info');
          return;
        }
        
        // 3 kayıt ekle (bundle ID ile) ve dashboard'a push et
        const records = [];
        
        if (quick.matches === 1) {
          const quickRecord = this.addRecord('quick', quick.selector, quick.matches, quick.score, 'json-export');
          if (quickRecord) records.push(quickRecord);
        }
        if (robust.matches === 1) {
          const robustRecord = this.addRecord('robust', robust.selector, robust.matches, robust.score, 'json-export');
          if (robustRecord) records.push(robustRecord);
        }
        if (ai.matches === 1) {
          const aiRecord = this.addRecord('ai', ai.selector, ai.matches, ai.score, 'json-export');
          if (aiRecord) records.push(aiRecord);
        }
        
        // Dashboard'a 3'lü set push et
        if (records.length > 0) {
          this.pushBundleToDashboard(records);
        }
        
        // Yeni standart JSON veri yapısı
        const jsonData = [
          {
            mode: "quick",
            selector: quick.selector,
            confidence: quick.score,
            risk: this.calculateStandardRiskLevel(quick.score),
            matchedCount: quick.matches,
            signals: {
              textSimilarity: quick.strategy === 'text-based' ? Math.round(quick.score * 0.4) : 0,
              attributes: [quick.strategy],
              role: quick.strategy === 'role-based' ? 'button' : null,
              context: []
            },
            explanations: this.generateQuickExplanation(quick)
          },
          {
            mode: "robust",
            selector: robust.selector,
            confidence: robust.score,
            risk: this.calculateStandardRiskLevel(robust.score),
            matchedCount: robust.matches,
            signals: {
              textSimilarity: 0,
              attributes: robust.strategy === 'multi-attr' ? ['data-testid', 'aria-label', 'id'] : [robust.strategy],
              role: robust.strategy === 'parent+attr' ? 'button' : null,
              context: robust.strategy === 'parent+attr' ? ['parent-context'] : []
            },
            explanations: this.generateRobustExplanation(robust)
          },
          {
            mode: "ai_healed",
            selector: ai.selector,
            confidence: ai.score,
            risk: this.calculateStandardRiskLevel(ai.score),
            matchedCount: ai.matches,
            signals: {
              textSimilarity: Math.round(ai.score * 0.4),
              attributes: ['semantic', 'text', 'context'],
              role: ai.strategy === 'semantic' ? 'button' : null,
              context: ai.strategy === 'form-context' ? ['label-for', 'fieldset-legend'] : []
            },
            explanations: this.generateAIExplanation(ai, {})
          }
        ];
        
        // Cross-origin kontrolü
        if (this.isCrossOrigin) {
          jsonData.forEach(locator => {
            locator.confidence = 0;
            locator.risk = 'Yüksek';
            locator.explanations = 'Cross-origin erişim engellendi';
          });
        }
        
        // Dosya adı oluştur
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
        const filename = `testlocatorx_${window.location.hostname || 'unknown'}_${timestamp}_${elementHint}.json`;
        
        // JSON indir
        const dataStr = JSON.stringify(jsonData, null, 2);
        const dataBlob = new Blob([dataStr], { type: 'application/json' });
        
        const link = document.createElement('a');
        link.href = URL.createObjectURL(dataBlob);
        link.download = filename;
        link.click();
        
        // Başarı toast'u göster
        if (records.length > 0) {
          this.showToast(`JSON indirildi — ${filename} (${records.length} kayıt eklendi)`, 'success');
        } else {
          this.showToast('Bu anda indirilecek öğe yok', 'warning');
        }
        
        console.log('[TLX] Locators downloaded successfully:', jsonData);
        
        // Kayıt listesine ekle (opsiyonel)
        this.locatorHistory.push(jsonData);
        this.updateDownloadButton();
        
      } catch (error) {
        console.error('[TLX] Download error:', error);
        this.showToast('İndirme başarısız — tekrar deneyin', 'error');
      }
    }

    updateDownloadButton() {
      if (!this.panel) return;
      
      const downloadBtn = this.panel.querySelector('.download-btn');
      if (downloadBtn) {
        // JSON indirme butonu her zaman aktif
        downloadBtn.disabled = false;
        downloadBtn.style.opacity = '1';
        downloadBtn.style.cursor = 'pointer';
        downloadBtn.title = 'Tek tıkla 3\'lü locator seti indir';
        downloadBtn.innerHTML = '⬇';
      }
    }

    handleDragStart(event) {
      if (!this.isPinned) return;
      
      const startX = event.clientX - this.panelPosition.x;
      const startY = event.clientY - this.panelPosition.y;
      
      const handleDragMove = (e) => {
        let newX = e.clientX - startX;
        let newY = e.clientY - startY;
        
        // Clamp to viewport (kenar emniyeti 12px)
        const panelRect = this.panel.getBoundingClientRect();
        newX = Math.max(12, Math.min(newX, window.innerWidth - panelRect.width - 12));
        newY = Math.max(12, Math.min(newY, window.innerHeight - panelRect.height - 12));
        
        this.panel.style.transform = `translate3d(${newX}px, ${newY}px, 0)`;
        this.panelPosition = { x: newX, y: newY };
      };
      
      const handleDragEnd = () => {
        document.removeEventListener('mousemove', handleDragMove);
        document.removeEventListener('mouseup', handleDragEnd);
      };
      
      document.addEventListener('mousemove', handleDragMove);
      document.addEventListener('mouseup', handleDragEnd);
    }

    copyLocatorText(button) {
      console.log('[TLX] copyLocatorText called with button:', button);
      
      // Buton her zaman çalışabilir, içerik kontrolü yapılsın
      console.log('[TLX] Copy button clicked, checking content...');
      
      const card = button.closest('.locator-card');
      if (!card) {
        console.log('[TLX] No card found for button');
        return;
      }

      const locatorField = card.querySelector('.locator-field');
      if (!card) {
        console.log('[TLX] No locator field found');
        return;
      }

      const text = locatorField.textContent.trim();
      if (!text || text === 'Hedef seçin...' || text === 'Hesaplanıyor...' || text === 'Hata!') {
        this.showToast('Selector henüz hazır değil, bekleyin...', 'info');
        return;
      }

      // Eşleşme sayısını doğrudan locator verisinden al
      let matches = 1; // Varsayılan olarak tek eşleşme kabul et
      
          // Locator kartından eşleşme sayısını al
    if (locatorField) {
      const selector = locatorField.textContent.trim();
      if (selector && selector !== 'Hedef seçin...' && selector !== 'Hesaplanıyor...' && selector !== 'Hata!') {
        // Selector'dan eşleşme sayısını hesapla
        try {
          // Selector'ı validate et
          if (this.isValidSelector(selector)) {
            matches = document.querySelectorAll(selector).length;
            console.log('[TLX] Selector matches:', selector, '→', matches);
          } else {
            console.log('[TLX] Selector validation failed, using default match count:', selector);
            matches = 1;
          }
        } catch (e) {
          console.warn('[TLX] Selector evaluation failed, using default:', selector, e.message);
          matches = 1; // Hata durumunda tek eşleşme kabul et
        }
      } else {
        // Selector henüz hazır değil
        console.log('[TLX] Selector not ready yet:', selector);
        matches = 0; // Henüz hazır değil
      }
    } else {
      // Locator field bulunamadı
      console.log('[TLX] Locator field not found');
      matches = 0; // Field bulunamadı
    }

    // Kopyala butonunu enable/disable yap
    this.updateCopyButtonState(card, matches);

      // Eşleşme sayısına göre kopyalama kontrolü
      if (matches === 0) {
        this.showToast('Hiç eşleşme yok', 'error');
        return;
      } else if (matches > 1) {
        const cardType = this.getCardType(card);
        this.showToast(`Tekil değil (n=${matches})`, 'warning');
        return; // Çoklu eşleşmede kopyalama yok
      }

      // Tek eşleşme: Kayıt ekle ve kopyala
      const cardType = this.getCardType(card);
      const strategy = cardType === 'AI-Healed' ? 'ai' : cardType.toLowerCase();
      const score = this.getScoreFromCard(card);
      
      if (score > 0) {
        console.log('[TLX] Adding record for copy:', { strategy, selector: text, matches, score, mode: 'click' });
        const record = this.addRecord(strategy, text, matches, score, 'click');
        if (record) {
          console.log('[TLX] Record added successfully:', record);
          
          // Dashboard'a push et
          this.pushRecordToDashboard(record);
          
          // Toast göster
          this.showToast(`${cardType} locator kopyalandı — kayıt eklendi.`, 'success');
        } else {
          console.error('[TLX] Failed to add record');
          this.showToast('Kayıt eklenemedi', 'error');
          return;
        }
      }

      console.log('[TLX] Copying locator:', text);

      // User-gesture içinde kopyalama
      this.copyToClipboard(text, card, matches);
    }

    copyToClipboard(text, card, matches) {
      // Öncelik: navigator.clipboard
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(() => {
          console.log('[TLX] Locator copied successfully via clipboard API');
          this.showCopySuccessToast(card, matches);
        }).catch(err => {
          console.error('[TLX] Clipboard API failed, trying fallback:', err);
          this.fallbackCopy(text, card, matches);
        });
      } else {
        // Fallback: execCommand
        this.fallbackCopy(text, card, matches);
      }
    }

    fallbackCopy(text, card, matches) {
      try {
        // Geçici input oluştur
        const tempInput = document.createElement('input');
        tempInput.style.position = 'absolute';
        tempInput.style.left = '-9999px';
        tempInput.value = text;
        document.body.appendChild(tempInput);
        
        // Select ve copy
        tempInput.select();
        tempInput.setSelectionRange(0, 99999);
        const success = document.execCommand('copy');
        
        // Temizlik
        document.body.removeChild(tempInput);
        
        if (success) {
          console.log('[TLX] Locator copied successfully via execCommand');
          this.showCopySuccessToast(card, matches);
        } else {
          throw new Error('execCommand copy failed');
        }
      } catch (err) {
        console.error('[TLX] Fallback copy failed:', err);
        this.showToast('Kopyalanamadı — Tarayıcı izin vermedi', 'error');
      }
    }

    showCopySuccessToast(card, matches) {
      const cardType = this.getCardType(card);
      let message = '';
      
      if (matches === 1) {
        if (cardType === 'Robust') {
          message = 'Robust locator kopyalandı';
        } else if (cardType === 'Quick') {
          message = 'Quick locator kopyalandı';
        } else if (cardType === 'AI-Healed') {
          message = 'AI-Healed locator kopyalandı';
        } else {
          message = `${cardType} locator kopyalandı`;
        }
      } else {
        message = `${cardType} locator kopyalandı (${matches} eşleşme)`;
      }
      
      this.showToast(`Kopyalandı — ${message}`, 'success');
    }

    getCardType(card) {
      if (card.classList.contains('quick')) return 'Quick';
      if (card.classList.contains('robust')) return 'Robust';
      if (card.classList.contains('ai')) return 'AI-Healed';
      return 'Locator';
    }

    // Selector validation fonksiyonu - Akıllı versiyon
    isValidSelector(selector) {
      if (!selector || typeof selector !== 'string') {
        return false;
      }
      
      // Boş veya çok kısa selector'ları reddet
      if (selector.length < 2) {
        return false;
      }
      
      // Tehlikeli selector'ları reddet
      const dangerousPatterns = [
        /<script/i,
        /javascript:/i,
        /data:text\/html/i,
        /vbscript:/i
      ];
      
      for (const pattern of dangerousPatterns) {
        if (pattern.test(selector)) {
          return false;
        }
      }
      
      // Yaygın geçerli selector pattern'larını kabul et
      const validPatterns = [
        /^[a-zA-Z][a-zA-Z0-9_-]*$/, // ID: #element
        /^\[data-[a-zA-Z-]+="[^"]*"\]$/, // data-* attribute
        /^[a-zA-Z]+\.[a-zA-Z0-9_-]+(\.[a-zA-Z0-9_-]+)*$/, // class: .class1.class2
        /^[a-zA-Z]+\[[a-zA-Z-]+="[^"]*"\]$/, // tag[attr="value"]
        /^[a-zA-Z]+#[a-zA-Z0-9_-]+$/, // tag#id
        /^[a-zA-Z]+\.[a-zA-Z0-9_-]+\[[a-zA-Z-]+="[^"]*"\]$/, // tag.class[attr="value"]
        /^[a-zA-Z]+:nth-child\(\d+\)$/, // nth-child
        /^[a-zA-Z]+:nth-of-type\(\d+\)$/, // nth-of-type
        /^[a-zA-Z]+:first-child$/, // first-child
        /^[a-zA-Z]+:last-child$/ // last-child
      ];
      
      // Pattern kontrolü
      for (const pattern of validPatterns) {
        if (pattern.test(selector)) {
          return true;
        }
      }
      
      // Karmaşık selector'lar için DOM test
      try {
        // Test selector'ı (DOM'da olmasa da syntax kontrolü)
        const testElement = document.createElement('div');
        testElement.querySelector(selector);
        return true;
      } catch (e) {
        // Son çare: basit string kontrolü
        return this.isSimpleValidSelector(selector);
      }
    }

    // Basit selector validation (fallback)
    isSimpleValidSelector(selector) {
      // Temel güvenlik kontrolü
      if (selector.includes('<') || selector.includes('>')) {
        return false; // HTML tag'leri yasak
      }
      
      // Yaygın geçerli karakterler
      const validChars = /^[a-zA-Z0-9\[\]\(\)\-\s\.\#\:\=\_\""\s]+$/;
      return validChars.test(selector);
    }

    // Dashboard'a kayıt push et
    pushRecordToDashboard(record) {
      try {
        // Background'a mesaj gönder
        chrome.runtime.sendMessage({
          type: 'TLX_RECORD_ADD',
          record: record
        }).then(response => {
          if (response && response.success) {
            console.log('[TLX] Record pushed to dashboard successfully');
          } else {
            console.warn('[TLX] Failed to push record to dashboard:', response);
          }
        }).catch(err => {
          console.error('[TLX] Error pushing record to dashboard:', err);
        });
      } catch (err) {
        console.error('[TLX] Failed to send message to background:', err);
      }
    }

    // Dashboard'a 3'lü set push et
    pushBundleToDashboard(records) {
      try {
        // Background'a bundle mesajı gönder
        chrome.runtime.sendMessage({
          type: 'TLX_RECORD_ADD_BUNDLE',
          records: records,
          bundleId: this.currentBundleId
        }).then(response => {
          if (response && response.success) {
            console.log('[TLX] Bundle pushed to dashboard successfully:', records.length, 'records');
          } else {
            console.warn('[TLX] Failed to push bundle to dashboard:', response);
          }
        }).catch(err => {
          console.error('[TLX] Error pushing bundle to dashboard:', err);
        });
      } catch (err) {
        console.error('[TLX] Failed to send bundle message to background:', err);
      }
    }

    // Kopyala buton durumunu güncelle
    updateCopyButtonState(card, matches) {
      const copyButton = card.querySelector('.copy-btn');
      if (!copyButton) return;
      
      console.log('[TLX] Update Copy Button State:', {
        cardType: this.getCardType(card),
        matches: matches,
        button: !!copyButton
      });
      
      // Buton her zaman aktif olsun, ama içerik kontrolü yapılsın
      copyButton.disabled = false;
      copyButton.style.opacity = '1';
      copyButton.style.cursor = 'pointer';
      copyButton.classList.remove('disabled');
      
      if (matches === 1) {
        copyButton.title = 'Locator\'ı kopyala';
        console.log('[TLX] Copy button ready for matches = 1');
      } else {
        // Daha açıklayıcı tooltip ama buton aktif
        if (matches === 0) {
          copyButton.title = 'Element seçilmedi veya selector hazır değil (tıklanabilir)';
        } else if (matches > 1) {
          copyButton.title = `Tekil değil (n=${matches}) ama tıklanabilir`;
        } else {
          copyButton.title = 'Selector henüz hesaplanmadı (tıklanabilir)';
        }
        console.log('[TLX] Copy button clickable for matches =', matches);
      }
    }

    // JSON export buton durumunu güncelle
    updateJSONExportButtonState() {
      const downloadBtn = this.panel?.querySelector('.download-btn');
      if (!downloadBtn) return;
      
      // 3 locator hazır mı kontrol et - Sadece card varlığı değil, selector içeriği de kontrol et
      const quickCard = this.panel?.querySelector('.locator-card.quick');
      const robustCard = this.panel?.querySelector('.locator-card.robust');
      const aiCard = this.panel?.querySelector('.locator-card.ai');
      
      // Her card'ta geçerli selector var mı kontrol et
      const quickSelector = quickCard?.querySelector('.locator-field')?.textContent?.trim();
      const robustSelector = robustCard?.querySelector('.locator-field')?.textContent?.trim();
      const aiSelector = aiCard?.querySelector('.locator-field')?.textContent?.trim();
      
      // Selector'lar geçerli ve boş değil mi?
      const isQuickValid = quickSelector && quickSelector !== 'Hesaplanıyor...' && quickSelector !== 'Hata!';
      const isRobustValid = robustSelector && robustSelector !== 'Hesaplanıyor...' && robustSelector !== 'Hata!';
      const isAIValid = aiSelector && aiSelector !== 'Hesaplanıyor...' && aiSelector !== 'Hata!';
      
      const isReady = isQuickValid && isRobustValid && isAIValid;
      
      console.log('[TLX] JSON Export Button State Check:', {
        quick: { card: !!quickCard, selector: quickSelector, valid: isQuickValid },
        robust: { card: !!robustCard, selector: robustSelector, valid: isRobustValid },
        ai: { card: !!aiCard, selector: aiSelector, valid: isAIValid },
        isReady: isReady
      });
      
      // Buton her zaman aktif olsun, ama içerik kontrolü yapılsın
      downloadBtn.disabled = false;
      downloadBtn.style.opacity = '1';
      downloadBtn.style.cursor = 'pointer';
      
      if (isReady) {
        downloadBtn.title = 'Tek tıkla 3\'lü locator seti indir';
        downloadBtn.classList.remove('disabled');
        console.log('[TLX] JSON Export button ready');
      } else {
        downloadBtn.title = '3 locator hazır değil, ama tıklanabilir';
        downloadBtn.classList.remove('disabled');
        console.log('[TLX] JSON Export button clickable but not ready');
      }
    }

    // Risk seviyesi hesaplama fonksiyonu
    calculateRiskLevel(cardType, selector, matches) {
      // Eşleşme sayısı kontrolü (öncelik 1)
      if (matches === 0) {
        return { level: 'Eşleşme Yok', color: '#dc3545', icon: '✗' };
      } else if (matches > 1) {
        return { level: 'Çoklu Eşleşme', color: '#dc3545', icon: '⚠' };
      }
      
      // Quick Locator: data-testid, id gibi stabil alanlar → Düşük Risk
      if (cardType === 'Quick') {
        if (selector.includes('data-testid') || selector.includes('id=') || selector.includes('#')) {
          return { level: 'Düşük Risk', color: '#28a745', icon: '🟢' };
        }
        return { level: 'Orta Risk', color: '#ffc107', icon: '🟡' };
      }
      
      // Robust Locator: Karmaşık selector'lar → Orta Risk
      if (cardType === 'Robust') {
        if (selector.includes('[') && selector.includes(']') && selector.split('[').length > 2) {
          return { level: 'Orta Risk', color: '#ffc107', icon: '🟡' };
        }
        return { level: 'Düşük Risk', color: '#28a745', icon: '🟢' };
      }
      
      // AI-Healed Locator: Güven puanı tabanlı güven seviyesi
      if (cardType === 'AI-Healed') {
        // AI-Healed için güven puanını al
        const aiScore = this.getAIScore(selector);
        if (aiScore >= 80) {
          return { level: 'Yüksek Güven', color: '#28a745', icon: '🟢' };
        } else if (aiScore >= 55) {
          return { level: 'Orta Güven', color: '#ffc107', icon: '🟡' };
        } else {
          return { level: 'Düşük Güven', color: '#dc3545', icon: '🔴' };
        }
      }
      
      // Varsayılan
      return { level: 'Orta Risk', color: '#ffc107', icon: '🟡' };
    }

        // Yeni rozet sistemi - Risk seviyesi tabanlı
    addMatchBadge(card, matches) {
      // Mevcut rozeti kaldır
      this.removeMatchBadge(card);
      
      const badge = document.createElement('div');
      badge.className = 'match-badge';
      
      // Locator tipini ve selector'ı al
      const cardType = this.getCardType(card);
      const locatorField = card.querySelector('.locator-field');
      const selector = locatorField ? locatorField.textContent.trim() : '';
      
      // Risk seviyesini hesapla
      const riskInfo = this.calculateRiskLevel(cardType, selector, matches);
      
      // AI-Healed için özel rozet formatı
      if (cardType === 'AI-Healed') {
        const aiScore = this.getAIScore(selector);
        const explanation = this.generateAIExplanation({ selector, strategy: 'ai' }, {});
        
        // Çoklu eşleşme durumunda uyarı rozeti
        if (matches > 1) {
          badge.style.cssText = `
            position: absolute;
            bottom: 4px;
            right: 4px;
            background: #dc3545;
            color: white;
            padding: 4px 8px;
            border-radius: 8px;
            font-size: 10px;
            font-weight: 600;
            z-index: 10;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 2px;
            box-shadow: 0 1px 3px rgba(0,0,0,0.2);
            min-width: 80px;
            text-align: center;
          `;
          
          badge.innerHTML = `
            <div>⚠ ${matches} Eşleşme</div>
            <div style="font-size: 9px; opacity: 0.9;">Yüksek Risk</div>
            <div style="font-size: 8px; opacity: 0.8;">Güven: ${aiScore}%</div>
          `;
          badge.title = `⚠ ${matches} öğe eşleşiyor\nYüksek Risk\nGüven Skoru: ${aiScore}/100\n\nNeden yüksek risk?\n• Çoklu eşleşme (${matches} öğe)\n• Tek eşleşme için daha spesifik selector gerekli\n• UI değişikliklerinde kırılabilir`;
        } else {
          badge.style.cssText = `
            position: absolute;
            bottom: 4px;
            right: 4px;
            background: ${riskInfo.color};
            color: white;
            padding: 4px 8px;
            border-radius: 8px;
            font-size: 10px;
            font-weight: 600;
            z-index: 10;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 2px;
            box-shadow: 0 1px 3px rgba(0,0,0,0.2);
            min-width: 80px;
            text-align: center;
          `;
          
          badge.innerHTML = `
            <div>${riskInfo.icon} ${riskInfo.level}</div>
            <div style="font-size: 9px; opacity: 0.9;">Güven: ${aiScore}%</div>
          `;
          badge.title = `${riskInfo.level}\nGüven Skoru: ${aiScore}/100\n\n${this.getConfidenceExplanation(aiScore)}\n\n${explanation}`;
        }
      } else {
        // Quick ve Robust için standart format
        const score = this.getScoreFromCard(card);
        
        badge.style.cssText = `
          position: absolute;
          bottom: 4px;
          right: 4px;
          background: ${riskInfo.color};
          color: white;
          padding: 4px 8px;
          border-radius: 8px;
          font-size: 10px;
          font-weight: 600;
          z-index: 10;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 2px;
          box-shadow: 0 1px 3px rgba(0,0,0,0.2);
          min-width: 80px;
          text-align: center;
        `;
        
        if (matches === 1) {
          badge.innerHTML = `
            <div>${riskInfo.icon} ${riskInfo.level}</div>
            <div style="font-size: 9px; opacity: 0.9;">Güven: ${score}%</div>
          `;
          badge.title = `${riskInfo.level}\nGüven Skoru: ${score}/100\n\nMükemmel! Bu locator sadece 1 öğe ile eşleşiyor.\n\n${this.getRiskExplanation(cardType, score)}`;
        } else if (matches === 0) {
          badge.innerHTML = `
            <div>✗ Eşleşme Yok</div>
            <div style="font-size: 9px; opacity: 0.9;">Yüksek Risk</div>
          `;
          badge.title = 'Eşleşme Yok\nYüksek Risk\n\nBu locator hiçbir öğe ile eşleşmiyor.\nSayfa değişmiş olabilir.';
        } else {
          badge.innerHTML = `
            <div>⚠ ${matches} Eşleşme</div>
            <div style="font-size: 9px; opacity: 0.9;">Yüksek Risk</div>
          `;
          badge.title = `⚠ ${matches} Eşleşme\nYüksek Risk\n\nBu locator ${matches} öğe ile eşleşiyor.\nTek eşleşme için daha spesifik selector gerekli.`;
        }
      }
      
      // Locator field'a ekle
      if (locatorField) {
        locatorField.appendChild(badge);
      }
    }

    removeMatchBadge(card) {
      const existingBadge = card.querySelector('.match-badge');
      if (existingBadge) {
        existingBadge.remove();
      }
    }



    // Yeni standart puanlama sistemi - Tüm modlar için
    calculateQuickScore(matches, strategy) {
      // Quick Locator için özel context ve penalties
      const context = {
        visible: true,
        clickable: true,
        hasIcon: false,
        hasLabel: false,
        hasParent: false
      };
      
      const penalties = {
        nthChild: strategy === 'nth-child',
        dynamicClass: false,
        longXPath: false,
        invisible: false,
        overlay: false,
        multipleMatches: matches > 1,
        textDependent: false
      };
      
      // Quick için attribute listesi
      const attributes = [strategy];
      
      return this.calculateStandardScore(matches, strategy, attributes, context, penalties);
    }

    calculateRobustScore(matches, strategy, attrCount) {
      // Robust Locator için context
      const context = {
        visible: true,
        clickable: true,
        hasIcon: attrCount > 2,
        hasLabel: strategy === 'parent+attr',
        hasParent: strategy === 'parent+attr'
      };
      
      const penalties = {
        nthChild: false,
        dynamicClass: false,
        longXPath: false,
        invisible: false,
        overlay: false,
        multipleMatches: matches > 1,
        textDependent: false
      };
      
      // Robust için attribute listesi
      const attributes = Array(attrCount).fill('attribute');
      
      return this.calculateStandardScore(matches, strategy, attributes, context, penalties);
    }

    calculateAIScore(matches, strategy) {
      let score = 0;
      
      // 1. Eşleşme sayısı (40 puan)
      if (matches === 1) score += 40;
      else if (matches <= 3) score += 25;
      else if (matches <= 5) score += 15;
      else score += 5;
      
      // 2. Strateji bonusu (35 puan)
      if (strategy === 'data-testid') score += 35;
      else if (strategy === 'data-qa') score += 32;
      else if (strategy === 'data-test') score += 30;
      else if (strategy === 'role+aria') score += 28;
      else if (strategy === 'name') score += 25;
      else if (strategy === 'type') score += 22;
      else if (strategy === 'text+tag') score += 20;
      else if (strategy === 'class+tag') score += 18;
      else if (strategy === 'parent+tag') score += 15;
      else if (strategy === 'tag-only') score += 5; // Çok düşük
      
      // 3. Tekillik bonusu (15 puan)
      if (matches === 1) score += 15;
      else if (matches <= 3) score += 8;
      else if (matches <= 5) score += 3;
      
      // 4. Strateji cezaları
      if (strategy === 'tag-only') score -= 20; // Sadece tag için büyük ceza
      if (strategy === 'text+tag') score -= 10; // Metin bağımlılığı için ceza
      
      // 5. Çoklu eşleşme cezası
      if (matches > 1) score -= 15;
      if (matches > 5) score -= 25;
      
      return Math.max(0, Math.min(100, Math.round(score)));
    }

    isSemanticElement(target) {
      const semanticTags = ['button', 'input', 'select', 'textarea', 'label', 'img'];
      return semanticTags.includes(target.tagName.toLowerCase());
    }

    generateSemanticSelector(target) {
      const tag = target.tagName.toLowerCase();
      
      if (tag === 'button') {
        if (target.getAttribute('aria-label')) {
          return `button[aria-label="${target.getAttribute('aria-label')}"]`;
        }
        if (target.innerText && target.innerText.trim().length <= 20) {
          return `button:contains("${target.innerText.trim()}")`;
        }
      }
      
      if (tag === 'input') {
        if (target.getAttribute('placeholder')) {
          return `input[placeholder="${target.getAttribute('placeholder')}"]`;
        }
        if (target.getAttribute('type')) {
          return `input[type="${target.getAttribute('type')}"]`;
        }
      }
      
      if (tag === 'a') {
        if (target.getAttribute('href')) {
          return `a[href="${target.getAttribute('href')}"]`;
        }
        if (target.innerText && target.innerText.trim().length <= 30) {
          return `a:contains("${target.innerText.trim()}")`;
        }
      }
      
      return null;
    }

    generateTextSelector(target) {
      const text = target.innerText || target.textContent || '';
      const normalized = text.trim().replace(/\s+/g, ' ').substring(0, 50);
      
      if (normalized.length > 0 && normalized.length <= 30 && !this.isDynamicText(normalized)) {
        return `${target.tagName.toLowerCase()}:contains("${normalized}")`;
      }
      
      return null;
    }

    isFormElement(target) {
      const formTags = ['input', 'select', 'textarea', 'button'];
      return formTags.includes(target.tagName.toLowerCase());
    }

    generateFormSelector(target) {
      // label[for] kontrolü
      if (target.id) {
        const label = document.querySelector(`label[for="${target.id}"]`);
        if (label && label.innerText) {
          return `label:contains("${label.innerText.trim()}") + ${target.tagName.toLowerCase()}`;
        }
      }
      
      // fieldset > legend kontrolü
      const fieldset = target.closest('fieldset');
      if (fieldset) {
        const legend = fieldset.querySelector('legend');
        if (legend && legend.innerText) {
          return `fieldset:has(legend:contains("${legend.innerText.trim()}")) ${target.tagName.toLowerCase()}`;
        }
      }
      
      return null;
    }

    generateSiblingSelector(target) {
      const parent = target.parentElement;
      if (!parent) return null;
      
      const siblings = Array.from(parent.children);
      const index = siblings.indexOf(target);
      
      // Önceki sibling kontrolü
      if (index > 0) {
        const prevSibling = siblings[index - 1];
        if (prevSibling.innerText && prevSibling.innerText.trim().length <= 20) {
          return `${prevSibling.tagName.toLowerCase()}:contains("${prevSibling.innerText.trim()}") + ${target.tagName.toLowerCase()}`;
        }
      }
      
      // Sonraki sibling kontrolü
      if (index < siblings.length - 1) {
        const nextSibling = siblings[index + 1];
        if (nextSibling.innerText && nextSibling.innerText.trim().length <= 20) {
          return `${target.tagName.toLowerCase()} + ${nextSibling.tagName.toLowerCase()}:contains("${nextSibling.innerText.trim()}")`;
        }
      }
      
      return null;
    }

    addDuplicateWarning(card, message) {
      // Duplicate uyarı mesajları kaldırıldı - sadece console'a log
      console.log('[TLX] Duplicate warning:', message);
    }

    addScoreInfo(card, score) {
      // Mevcut skor bilgisini kaldır
      this.removeScoreInfo(card);
      
      const scoreInfo = document.createElement('div');
      scoreInfo.className = 'score-info';
      
      const riskLevel = this.getRiskLevel(score);
      const riskColor = this.getRiskColor(score);
      
      scoreInfo.style.cssText = `
        position: absolute;
        bottom: 8px;
        right: 8px;
        font-size: 10px;
        color: white;
        background: ${riskColor};
        padding: 4px 8px;
        border-radius: 12px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      `;
      scoreInfo.textContent = `${riskLevel} (${(score * 100).toFixed(0)}%)`;
      
      card.appendChild(scoreInfo);
    }

    removeScoreInfo(card) {
      const existingScore = card.querySelector('.score-info');
      if (existingScore) {
        existingScore.remove();
      }
    }

    removeDuplicateWarning(card) {
      const existingWarning = card.querySelector('.duplicate-warning');
      if (existingWarning) {
        existingWarning.remove();
      }
    }

    updateDownloadButton() {
      if (!this.panel) return;
      
      const downloadBtn = this.panel.querySelector('.download-btn');
      if (!downloadBtn) return;
      
      // Anchor ve 3 kart hesaplanma kontrolü
      const hasAnchor = this.currentTarget !== null;
      const hasCalculatedCards = this.panel.querySelectorAll('.locator-field .valid-locator').length === 3;
      
      // Buton durumu - Badge yok, sadece tooltip
      if (!hasAnchor || !hasCalculatedCards) {
        downloadBtn.disabled = true;
        downloadBtn.style.opacity = '0.5';
        downloadBtn.style.cursor = 'not-allowed';
        
        // Tooltip ekle
        downloadBtn.title = !hasAnchor ? 'Bu anda indirilecek öğe yok' : '3 kart henüz hesaplanmadı';
      } else {
        downloadBtn.disabled = false;
        downloadBtn.style.opacity = '1';
        downloadBtn.style.cursor = 'pointer';
        downloadBtn.title = 'Tek tıkla 3\'lü locator seti indir';
      }
    }



    generateElementHint(target) {
      let hint = target.tagName.toLowerCase();
      
      // ID varsa ekle
      if (target.id && !this.isAutoGeneratedId(target.id)) {
        hint += `#${target.id}`;
      }
      // Yoksa kısa metin ekle
      else if (target.innerText || target.textContent) {
        const text = (target.innerText || target.textContent).trim();
        if (text.length > 0 && text.length <= 20) {
          hint += `_${text.replace(/\s+/g, '_')}`;
        }
      }
      
      return hint;
    }

    getTargetText(target) {
      const text = (target.innerText || target.textContent || '').trim();
      return text.length > 80 ? text.substring(0, 80) + '...' : text;
    }

    getTargetAttributes(target) {
      const attrs = {};
      const importantAttrs = ['role', 'aria-label', 'aria-describedby', 'data-testid', 'data-qa', 'name', 'type', 'placeholder'];
      
      importantAttrs.forEach(attr => {
        const value = target.getAttribute(attr);
        if (value) {
          attrs[attr] = value;
        }
      });
      
      return attrs;
    }

    showToast(message, type = 'info') {
      console.log('[TLX] showToast called:', message, type); // Debug log
      
      // Test için her zaman çalışsın
      if (!this.toasts) this.toasts = [];
      
      // Mevcut toast'ları temizle (maksimum 3)
      this.cleanupToasts();
      
      const toast = document.createElement('div');
      toast.className = `testlocatorx-toast toast-${type}`;
      
      // Toast stilleri - Sağda açılacak şekilde
      const styles = {
        position: 'fixed',
        top: '20px',
        right: '20px',
        width: '320px',
        minWidth: '280px',
        maxWidth: '360px',
        padding: '12px 16px',
        borderRadius: '8px',
        color: 'white',
        fontSize: '14px',
        fontWeight: '500',
        zIndex: '2147483647', // En yüksek z-index
        boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
        border: '2px solid rgba(255,255,255,0.3)',
        transform: 'translateX(100%)',
        opacity: '0',
        transition: 'all 150ms ease',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        fontFamily: 'Arial, sans-serif'
      };
      
      // Tip bazlı renkler ve ikonlar
      const toastConfig = {
        success: { color: '#10b981', icon: '✓' },
        warning: { color: '#f59e0b', icon: '⚠' },
        error: { color: '#ef4444', icon: '✖' },
        info: { color: '#3b82f6', icon: 'ⓘ' }
      };
      
      const config = toastConfig[type] || toastConfig.info;
      styles.background = config.color;
      
      // Stilleri uygula
      Object.assign(toast.style, styles);
      
      // İkon ve mesaj içeriği
      const icon = document.createElement('span');
      icon.style.cssText = 'font-size: 16px; font-weight: bold;';
      icon.textContent = config.icon;
      
      const content = document.createElement('div');
      content.style.cssText = 'flex: 1; line-height: 1.4;';
      
      // Başlık ve mesaj ayır
      const parts = message.split(' — ');
      if (parts.length > 1) {
        const title = document.createElement('div');
        title.style.cssText = 'font-weight: 600; margin-bottom: 2px;';
        title.textContent = parts[0];
        
        const detail = document.createElement('div');
        detail.style.cssText = 'font-size: 13px; opacity: 0.9;';
        detail.textContent = parts[1];
        
        content.appendChild(title);
        content.appendChild(detail);
      } else {
        content.textContent = message;
      }
      
      toast.appendChild(icon);
      toast.appendChild(content);
      
      // A11y
      toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
      
      // Toast'u ekle
      document.body.appendChild(toast);
      console.log('[TLX] Toast added to DOM:', toast); // Debug log
      
      // Animasyon - Sağdan açılacak
      setTimeout(() => {
        toast.style.transform = 'translateX(0)';
        toast.style.opacity = '1';
      }, 10);
      
      // Otomatik kapatma (5 saniye)
      setTimeout(() => {
        this.closeToast(toast);
      }, 5000);
      
      // Hover ile kapatma
      toast.addEventListener('mouseenter', () => {
        clearTimeout(this.toastTimer);
      });
      
      toast.addEventListener('mouseleave', () => {
        setTimeout(() => {
          this.closeToast(toast);
        }, 2000);
      });
      
      // Tıklama ile kapatma
      toast.addEventListener('click', () => {
        this.closeToast(toast);
      });
      
      // Toast listesine ekle
      if (!this.toasts) this.toasts = [];
      this.toasts.push(toast);
    }

    closeToast(toast) {
      toast.style.transform = 'translateX(100%)';
      toast.style.opacity = '0';
      setTimeout(() => {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
          // Listeden de kaldır
          const index = this.toasts.indexOf(toast);
          if (index > -1) {
            this.toasts.splice(index, 1);
          }
        }
      }, 150);
    }

    cleanupToasts() {
      if (!this.toasts) this.toasts = [];
      
      // Maksimum 3 toast
      if (this.toasts.length >= 3) {
        const oldestToast = this.toasts.shift();
        if (oldestToast && oldestToast.parentNode) {
          oldestToast.parentNode.removeChild(oldestToast);
        }
      }
    }

    // Metin benzerliği hesapla (Levenshtein/partial ratio)
    calculateTextSimilarity(candidate, normalizedTexts) {
      let maxSimilarity = 0;
      
      for (const [key, normalizedText] of Object.entries(normalizedTexts)) {
        if (!normalizedText) continue;
        
        // Basit benzerlik hesaplama (Levenshtein benzeri)
        const similarity = this.simpleSimilarity(normalizedText, candidate.text || '');
        maxSimilarity = Math.max(maxSimilarity, similarity);
      }
      
      return maxSimilarity;
    }

    // Basit benzerlik hesaplama
    simpleSimilarity(text1, text2) {
      if (!text1 || !text2) return 0;
      
      const longer = text1.length > text2.length ? text1 : text2;
      const shorter = text1.length > text2.length ? text2 : text1;
      
      if (longer.length === 0) return 1.0;
      
      const editDistance = this.levenshteinDistance(longer, shorter);
      return (longer.length - editDistance) / longer.length;
    }

    // Levenshtein mesafesi
    levenshteinDistance(str1, str2) {
      const matrix = [];
      
      for (let i = 0; i <= str2.length; i++) {
        matrix[i] = [i];
      }
      
      for (let j = 0; j <= str1.length; j++) {
        matrix[0][j] = j;
      }
      
      for (let i = 1; i <= str2.length; i++) {
        for (let j = 1; j <= str1.length; j++) {
          if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
            matrix[i][j] = matrix[i - 1][j - 1];
          } else {
            matrix[i][j] = Math.min(
              matrix[i - 1][j - 1] + 1,
              matrix[i][j - 1] + 1,
              matrix[i - 1][j] + 1
            );
          }
        }
      }
      
      return matrix[str2.length][str1.length];
    }

    // Attribute skoru hesapla
    calculateAttributeScore(candidate) {
      let score = 0;
      const selector = candidate.selector;
      
      if (selector.includes('data-testid')) score += 25;
      if (selector.includes('aria-label')) score += 20;
      if (selector.includes('id=')) score += 15;
      if (selector.includes('name=')) score += 10;
      
      return Math.min(100, score);
    }

    // Rol skoru hesapla
    calculateRoleScore(candidate) {
      if (candidate.strategy === 'role-based') return 100;
      if (candidate.selector.includes('button')) return 80;
      if (candidate.selector.includes('input')) return 60;
      return 40;
    }

    // Tekillik skoru hesapla
    calculateUniquenessScore(candidate) {
      try {
        const matches = document.querySelectorAll(candidate.selector).length;
        if (matches === 1) return 100;
        if (matches <= 3) return 70;
        if (matches <= 5) return 40;
        return 20;
      } catch (e) {
        return 50;
      }
    }

    // Bağlam skoru hesapla
    calculateContextScore(candidate) {
      let score = 0;
      
      // İkon kontrolü
      if (candidate.selector.includes('svg') || candidate.selector.includes('i')) {
        score += 30;
      }
      
      // Label eşleşmesi
      if (candidate.selector.includes('label')) {
        score += 40;
      }
      
      return Math.min(100, score);
    }

    // Kara liste kontrolü
    isBlacklistedSelector(selector) {
      const blacklist = [
        'nth-child',
        'nth-of-type',
        'xpath',
        'contains(',
        'text='
      ];
      
      return blacklist.some(term => selector.includes(term));
    }

    // Rol tabanlı selector üret
    generateRoleBasedSelector(target) {
      const tag = target.tagName.toLowerCase();
      const role = target.getAttribute('role');
      
      if (role) {
        return `${tag}[role="${role}"]`;
      }
      
      return tag;
    }

    // Görünür selector üret
    generateVisibleSelector(target) {
      const tag = target.tagName.toLowerCase();
      const type = target.getAttribute('type');
      
      if (type) {
        return `${tag}[type="${type}"]`;
      }
      
      return tag;
    }

    // Bağlam selector üret
    generateContextSelector(target, normalizedTexts) {
      // Yakın komşu elementleri kontrol et
      const parent = target.parentElement;
      if (parent && parent.tagName) {
        const parentTag = parent.tagName.toLowerCase();
        const tag = target.tagName.toLowerCase();
        
        return `${parentTag} > ${tag}`;
      }
      
      return null;
    }

    // Attribute selector üret
    generateAttributeSelector(target, normalizedTexts) {
      const tag = target.tagName.toLowerCase();
      const attributes = [];
      
      if (target.getAttribute('data-testid')) {
        attributes.push(`[data-testid="${target.getAttribute('data-testid')}"]`);
      }
      
      if (target.getAttribute('aria-label')) {
        attributes.push(`[aria-label="${target.getAttribute('aria-label')}"]`);
      }
      
      if (attributes.length > 0) {
        return `${tag}${attributes.join('')}`;
      }
      
      return null;
    }

    // Görünür ve tıklanabilir kontrol
    isVisibleAndClickable(target) {
      const style = window.getComputedStyle(target);
      return style.display !== 'none' && 
             style.visibility !== 'hidden' && 
             style.opacity !== '0' &&
             !target.disabled;
    }

    // AI-Healed Locator için güven puanını al
    getAIScore(selector) {
      try {
        // Selector'dan güven puanını çıkar
        // Bu fonksiyon AI-Healed Locator'ın üretim sırasında hesaplanan skorunu döndürür
        const target = this.currentTarget || document.body;
        const aiResult = this.generateAILocator(target);
        return aiResult.score || 50; // Varsayılan 50
      } catch (e) {
        console.error('[TLX] AI score calculation error:', e);
        return 50; // Hata durumunda varsayılan
      }
    }

    // Ortak puanlama sistemi (0-100) - Tüm modlar için standart
    calculateStandardScore(matches, strategy, attributes, context, penalties) {
      let score = 0;
      
      // 1. Eşleşme sayısı (40 puan)
      if (matches === 1) score += 40;
      else if (matches <= 3) score += 25;
      else if (matches <= 5) score += 15;
      else score += 5;
      
      // 2. Attribute kalitesi (25 puan)
      score += this.calculateAttributeQualityScore(attributes);
      
      // 3. Rol uyumu (15 puan)
      score += this.calculateRoleCompatibilityScore(strategy);
      
      // 4. Tekillik (10 puan)
      score += this.calculateUniquenessScore(matches);
      
      // 5. Görünürlük (5 puan)
      score += this.calculateVisibilityScore(context);
      
      // 6. Bağlam (5 puan)
      score += this.calculateContextScore(context);
      
      // 7. Kesintiler (penalties)
      score -= this.calculatePenaltyScore(penalties);
      
      return Math.max(0, Math.min(100, Math.round(score)));
    }

    // Attribute kalitesi skoru (0-25)
    calculateAttributeQualityScore(attributes) {
      let score = 0;
      
      if (!attributes || attributes.length === 0) return 0;
      
      for (const attr of attributes) {
        if (attr.includes('data-testid') || attr.includes('data-qa')) score += 8;
        else if (attr.includes('aria-label') || attr.includes('aria-labelledby')) score += 7;
        else if (attr.includes('id=') && !this.isAutoGeneratedId(attr.split('=')[1])) score += 6;
        else if (attr.includes('name=')) score += 5;
        else if (attr.includes('role=')) score += 4;
        else if (attr.includes('type=')) score += 3;
        else score += 1;
      }
      
      return Math.min(25, score);
    }

    // Rol uyumu skoru (0-15)
    calculateRoleCompatibilityScore(strategy) {
      if (strategy === 'data-testid' || strategy === 'data-qa') return 15;
      if (strategy === 'role-based' || strategy === 'aria-based') return 12;
      if (strategy === 'id-based') return 10;
      if (strategy === 'multi-attr') return 8;
      if (strategy === 'semantic') return 6;
      return 3;
    }

    // Tekillik skoru (0-10)
    calculateUniquenessScore(matches) {
      if (matches === 1) return 10;
      if (matches <= 3) return 7;
      if (matches <= 5) return 4;
      return 1;
    }

    // Görünürlük skoru (0-5)
    calculateVisibilityScore(context) {
      if (context && context.visible && context.clickable) return 5;
      if (context && context.visible) return 3;
      return 1;
    }

    // Bağlam skoru (0-5)
    calculateContextScore(context) {
      let score = 0;
      
      if (context && context.hasIcon) score += 2;
      if (context && context.hasLabel) score += 2;
      if (context && context.hasParent) score += 1;
      
      return Math.min(5, score);
    }

    // Kesinti skoru (0-50)
    calculatePenaltyScore(penalties) {
      let penalty = 0;
      
      if (!penalties) return 0;
      
      if (penalties.nthChild) penalty += 20;
      if (penalties.dynamicClass) penalty += 15;
      if (penalties.longXPath) penalty += 15;
      if (penalties.invisible) penalty += 10;
      if (penalties.overlay) penalty += 10;
      if (penalties.multipleMatches) penalty += 5;
      if (penalties.textDependent) penalty += 8;
      
      return Math.min(50, penalty);
    }

    // Risk seviyesi hesaplama (standart)
    calculateStandardRiskLevel(score) {
      if (score >= 85) return 'Düşük';
      if (score >= 70) return 'Orta';
      return 'Yüksek';
    }

    // Kesinti tespiti
    detectPenalties(selector, matches, context) {
      const penalties = {};
      
      // nth-child/index bağımlılığı
      penalties.nthChild = selector.includes('nth-child') || selector.includes('nth-of-type');
      
      // Dinamik class
      penalties.dynamicClass = selector.includes('class=') && 
        (selector.includes('ember') || selector.includes('react') || selector.includes('vue'));
      
      // Uzun XPath
      penalties.longXPath = selector.length > 100 || selector.split('/').length > 5;
      
      // Görünmez/overlay
      penalties.invisible = context && !context.visible;
      penalties.overlay = context && context.overlay;
      
      // Çoklu eşleşme
      penalties.multipleMatches = matches > 1;
      
      // Metin bağımlılığı
      penalties.textDependent = selector.includes(':contains(') || selector.includes('text=');
      
      return penalties;
    }

    // Quick Locator açıklama üret
    generateQuickExplanation(quick) {
      if (quick.matches === 1) {
        return `Tekil ${quick.strategy} bulundu - Yüksek güven`;
      } else if (quick.matches <= 3) {
        return `${quick.matches} eşleşme - Orta güven`;
      } else {
        return `${quick.matches} eşleşme - Düşük güven`;
      }
    }

    // Robust Locator açıklama üret
    generateRobustExplanation(robust) {
      if (robust.strategy === 'multi-attr') {
        return `Çoklu attribute + rol; tekillik sağlandı`;
      } else if (robust.strategy === 'parent+attr') {
        return `Parent bağlamı + attribute kombinasyonu`;
      } else {
        return `${robust.strategy} stratejisi ile üretildi`;
      }
    }

    // Öncelikli selector'ları üret (tekillik odaklı)
    generatePrioritySelectors(target) {
      const selectors = [];
      
      // 1. data-* attributes (en yüksek öncelik)
      if (target.getAttribute('data-testid')) {
        selectors.push({
          selector: `[data-testid="${target.getAttribute('data-testid')}"]`,
          strategy: 'data-testid',
          priority: 1,
          explanation: 'Tekil data-testid bulundu'
        });
      }
      
      if (target.getAttribute('data-qa')) {
        selectors.push({
          selector: `[data-qa="${target.getAttribute('data-qa')}"]`,
          strategy: 'data-qa',
          priority: 2,
          explanation: 'Tekil data-qa bulundu'
        });
      }
      
      if (target.getAttribute('data-test')) {
        selectors.push({
          selector: `[data-test="${target.getAttribute('data-test')}"]`,
          strategy: 'data-test',
          priority: 3,
          explanation: 'Tekil data-test bulundu'
        });
      }
      
      // 2. role + aria-label kombinasyonu
      if (target.getAttribute('role') && target.getAttribute('aria-label')) {
        selectors.push({
          selector: `[role="${target.getAttribute('role')}"][aria-label="${target.getAttribute('aria-label')}"]`,
          strategy: 'role+aria',
          priority: 4,
          explanation: 'Role + aria-label kombinasyonu'
        });
      }
      
      // 3. name attribute
      if (target.name) {
        selectors.push({
          selector: `[name="${target.name}"]`,
          strategy: 'name',
          priority: 5,
          explanation: 'Name attribute bulundu'
        });
      }
      
      // 4. type attribute
      if (target.getAttribute('type')) {
        selectors.push({
          selector: `[type="${target.getAttribute('type')}"]`,
          strategy: 'type',
          priority: 6,
          explanation: 'Type attribute bulundu'
        });
      }
      
      // 5. Kısa metin + tag (40 karakter sınırı)
      const text = target.innerText || target.textContent || '';
      if (text.trim().length > 0 && text.trim().length <= 40) {
        const normalizedText = text.trim().replace(/\s+/g, ' ');
        selectors.push({
          selector: `${target.tagName.toLowerCase()}:contains("${normalizedText}")`,
          strategy: 'text+tag',
          priority: 7,
          explanation: `Metin: "${normalizedText}"`
        });
      }
      
      // 6. Anlamlı class token'ları
      if (target.className) {
        const meaningfulClasses = target.className.split(' ')
          .filter(c => c && c.length > 3 && !this.isNumericClass(c) && !c.includes('ember') && !c.includes('react'))
          .slice(0, 2); // En fazla 2 class
        
        if (meaningfulClasses.length > 0) {
          selectors.push({
            selector: `${target.tagName.toLowerCase()}.${meaningfulClasses.join('.')}`,
            strategy: 'class+tag',
            priority: 8,
            explanation: `Anlamlı class: ${meaningfulClasses.join(', ')}`
          });
        }
      }
      
      // 7. Parent bağlamı + tag
      const parent = this.getStableParent(target);
      if (parent) {
        selectors.push({
          selector: `${parent} > ${target.tagName.toLowerCase()}`,
          strategy: 'parent+tag',
          priority: 9,
          explanation: 'Parent bağlamı ile'
        });
      }
      
      // 8. Sadece tag (en düşük öncelik, ceza uygulanır)
      selectors.push({
        selector: target.tagName.toLowerCase(),
        strategy: 'tag-only',
        priority: 10,
        explanation: 'Sadece tag - düşük güven'
      });
      
      return selectors;
    }

    // Kayıt sistemi - Dashboard için anlık kayıt
    addRecord(strategy, selector, matches, score, mode = 'click') {
      try {
        // Kayıt veri modeli
        const record = {
          ts: new Date().toISOString(),
          host: window.location.hostname,
          url: window.location.href,
          mode: mode,
          strategy: strategy,
          selector: selector,
          matches: matches,
          score: score / 100, // 0-100'den 0-1'e normalize
          confidence: this.getConfidenceLabel(score),
          risk: this.getRiskLabel(strategy, selector, matches),
          tag: this.getTagFromSelector(selector),
          text: this.getShortText(selector),
          bundleId: this.currentBundleId || this.generateBundleId(),
          version: '3.8.0'
        };

        // Chrome runtime message gönder
        console.log('[TLX] Sending record message to background:', record);
        chrome.runtime.sendMessage({
          type: 'TLX_RECORD_ADD',
          payload: record
        }).then(response => {
          console.log('[TLX] Record message response:', response);
        }).catch(err => {
          console.error('[TLX] Record message failed:', err);
        });

        console.log('[TLX] Record added:', record);
        return record;
      } catch (error) {
        console.error('[TLX] Record creation error:', error);
        return null;
      }
    }

    // Confidence label hesapla
    getConfidenceLabel(score) {
      if (score >= 80) return 'high';
      if (score >= 55) return 'medium';
      return 'low';
    }

    // Risk label hesapla
    getRiskLabel(strategy, selector, matches) {
      if (matches !== 1) return 'high';
      
      // Kırılgan selector kontrolü
      const isFragile = selector.includes(':nth-') || 
                       selector.includes(':nth-child') ||
                       (selector.split('.').length > 2 && !selector.includes('data-')) ||
                       selector.length > 100;
      
      if (isFragile) return 'medium';
      return 'low';
    }

    // Selector'dan tag çıkar
    getTagFromSelector(selector) {
      const match = selector.match(/^([a-z]+)/i);
      return match ? match[1] : 'unknown';
    }

    // Kısa metin al (80 char sınırı)
    getShortText(selector) {
      try {
        const element = document.querySelector(selector);
        if (!element) return '';
        
        const text = element.innerText || element.textContent || '';
        return text.trim().substring(0, 80);
      } catch (e) {
        return '';
      }
    }

    // Bundle ID oluştur
    generateBundleId() {
      this.currentBundleId = `bundle_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      return this.currentBundleId;
    }

    // 3'lü set için bundle ID oluştur
    createBundleForJSONExport() {
      this.currentBundleId = this.generateBundleId();
      console.log('[TLX] Bundle created for JSON export:', this.currentBundleId);
    }

    // Karttan skor al
    getScoreFromCard(card) {
      try {
        const cardType = this.getCardType(card);
        
        if (cardType === 'AI-Healed') {
          // AI-Healed için rozet metninden skor çıkar
          const badge = card.querySelector('.match-badge');
          if (badge) {
            const scoreMatch = badge.textContent.match(/Güven:\s*(\d+)/);
            return scoreMatch ? parseInt(scoreMatch[1]) : 0;
          }
        } else {
          // Quick/Robust için varsayılan skor
          return cardType === 'Quick' ? 85 : 75;
        }
        
        return 0;
      } catch (error) {
        console.error('[TLX] Score extraction error:', error);
        return 0;
      }
    }

    // Güven açıklaması
    getConfidenceExplanation(score) {
      if (score >= 80) {
        return 'Yüksek Güven: Bu locator çok stabil ve güvenilir.';
      } else if (score >= 55) {
        return 'Orta Güven: Bu locator genellikle stabil ama küçük değişikliklerde kırılabilir.';
      } else {
        return 'Düşük Güven: Bu locator kırılgan, UI değişikliklerinde bozulabilir.';
      }
    }

    // Risk açıklaması
    getRiskExplanation(cardType, score) {
      if (cardType === 'Quick') {
        if (score >= 80) {
          return 'Quick Locator: Stabil attribute kullanılıyor (id, data-testid)';
        } else if (score >= 60) {
          return 'Quick Locator: Orta stabilite, class veya name kullanılıyor';
        } else {
          return 'Quick Locator: Düşük stabilite, nth-child veya dinamik class';
        }
      } else if (cardType === 'Robust') {
        if (score >= 80) {
          return 'Robust Locator: Çoklu attribute + parent context, çok stabil';
        } else if (score >= 60) {
          return 'Robust Locator: Orta stabilite, bazı attribute\'lar kırılgan olabilir';
        } else {
          return 'Robust Locator: Düşük stabilite, karmaşık selector yapısı';
        }
      }
      return 'Locator analizi tamamlandı.';
    }
}

// Initialize content script
  const instance = new TestLocatorXContent();
  window.testLocatorXInstance = instance;
}
