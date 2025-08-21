// TestLocatorX Background Service Worker - MV3
console.log('[TLX Background] Service worker starting...');

// Event listener'ları kur
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[TLX Background] Message received:', message);
  
  switch (message.type) {
    case 'TLX_RECORD_ADD':
      handleRecordAdd(message.record, sendResponse);
      return true; // async response için
      
    case 'TLX_RECORD_ADD_BUNDLE':
      handleRecordBundle(message.records, message.bundleId, sendResponse);
      return true; // async response için
      
    default:
      console.log('[TLX Background] Unknown message type:', message.type);
      sendResponse({ success: false, error: 'Unknown message type' });
  }
});

// Tek kayıt ekleme
async function handleRecordAdd(record, sendResponse) {
  try {
    console.log('[TLX Background] Adding single record:', record);
    
    // Storage'dan mevcut kayıtları al
    const result = await chrome.storage.local.get(['tlxRecords']);
    const records = result.tlxRecords || [];
    
    // Yeni kayıt ekle
    records.unshift(record);
    
    // Storage'a kaydet
    await chrome.storage.local.set({ tlxRecords: records });
    
    // Dashboard'a push et
    await pushToDashboard([record]);
    
    console.log('[TLX Background] Record added successfully');
    sendResponse({ success: true, recordCount: records.length });
    
  } catch (error) {
    console.error('[TLX Background] Error adding record:', error);
    sendResponse({ success: false, error: error.message });
  }
}

// Bundle kayıt ekleme
async function handleRecordBundle(records, bundleId, sendResponse) {
  try {
    console.log('[TLX Background] Adding bundle records:', records.length, 'bundleId:', bundleId);
    
    // Storage'dan mevcut kayıtları al
    const result = await chrome.storage.local.get(['tlxRecords']);
    const existingRecords = result.tlxRecords || [];
    
    // Bundle ID'yi kayıtlara ekle
    const recordsWithBundle = records.map(record => ({
      ...record,
      bundleId: bundleId
    }));
    
    // Yeni kayıtları ekle
    const updatedRecords = [...recordsWithBundle, ...existingRecords];
    
    // Storage'a kaydet
    await chrome.storage.local.set({ tlxRecords: updatedRecords });
    
    // Dashboard'a push et - Gerçek insert akışı
    await pushToDashboard(recordsWithBundle, 'insert');
    
    console.log('[TLX Background] Bundle records added successfully');
    sendResponse({ success: true, recordCount: updatedRecords.length, bundleId });
    
  } catch (error) {
    console.error('[TLX Background] Error adding bundle records:', error);
    sendResponse({ success: false, error: error.message });
  }
}

// Dashboard'a push et - Sadece gerçek insert akışında toast göster
async function pushToDashboard(records, intent = 'insert') {
  try {
    // Tüm tab'lara mesaj gönder
    const tabs = await chrome.tabs.query({});
    
    for (const tab of tabs) {
      try {
        await chrome.tabs.sendMessage(tab.id, {
          type: 'TLX_RECORD_PUSH',
          records: records,
          intent: intent
        });
        console.log('[TLX Background] Record pushed to tab:', tab.id, 'intent:', intent);
      } catch (err) {
        // Tab'da content script yok, görmezden gel
        console.log('[TLX Background] Tab has no content script:', tab.id);
      }
    }
    
    // CRITICAL: Toast mesajları tamamen kaldırıldı
    console.log('[TLX Background] Toast blocked for all actions - user preference');
    
  } catch (error) {
    console.error('[TLX Background] Error pushing to dashboard:', error);
  }
}

// Tüm tab'lara toast göster - Intent bilgisi ile
async function showToastToAllTabs(level, title, message, intent = 'insert') {
  try {
    const tabs = await chrome.tabs.query({});
    
    for (const tab of tabs) {
      try {
        await chrome.tabs.sendMessage(tab.id, {
          type: 'TLX_TOAST',
          level: level,
          title: title,
          message: message,
          intent: intent
        });
      } catch (err) {
        // Tab'da content script yok, görmezden gel
      }
    }
  } catch (error) {
    console.error('[TLX Background] Error showing toast:', error);
  }
}

// Service worker kurulumu
chrome.runtime.onInstalled.addListener(() => {
  console.log('[TLX Background] Service worker installed');
});

chrome.runtime.onStartup.addListener(() => {
  console.log('[TLX Background] Service worker started');
});

console.log('[TLX Background] Service worker ready');
