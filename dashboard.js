// TestLocatorX Kayıt Sistemi - MV3 Optimistic UI
class TlxRecordSystem {
    constructor() {
        this.records = [];
        this.optimisticRecords = new Map();
        this.currentPage = 1;
        this.recordsPerPage = 10;
        this.filteredRecords = [];
        this.trendChart = null;
        this.isInitialized = false;
        this.chartCache = new Map(); // Grafik verisi önbelleği
        this.cacheExpiry = 5 * 60 * 1000; // 5 dakika
        
        // Veri tutarlılığı için yeni özellikler
        this.currentSnapshotId = null;
        this.lastRequestSequence = 0;
        this.pendingRequests = new Map();
        this.dataConsistency = {
            lastUpdate: null,
            dataFreshness: 'unknown',
            timezone: 'UTC',
            version: '3.9.0'
        };
        
        // Aksiyon türleri ve veri etkisi sistemi
        this.actionTypes = {
            READ_ONLY: 'read_only',      // Kopyala, Dışa Aktar - veri değiştirmez
            MUTATION: 'mutation'         // İçe Aktar, Sil - veri değiştirir
        };
        
        // Aksiyon tanımları
        this.actionDefinitions = {
            'copy': { type: this.actionTypes.READ_ONLY, description: 'Sadece panoya kopyalar, veri değiştirmez' },
            'export': { type: this.actionTypes.READ_ONLY, description: 'JSON indirir, veri değiştirmez' },
            'import': { type: this.actionTypes.MUTATION, description: 'Yeni kayıt ekler, metrikler artar' },
            'delete': { type: this.actionTypes.MUTATION, description: 'Kayıt çıkarır, metrikler azalır' },
            'refresh': { type: this.actionTypes.READ_ONLY, description: 'Veriyi yeniden okur, değiştirmez' }
        };
        
        // Skeleton loading state
        this.isLoading = true;
        this.lastActionTimestamp = null;
        
        // CRITICAL: Refresh mode flag - toast ve yeni kayıt eklemeyi engelle
        this.isRefreshMode = false;
        
        this.init();
    }

    async init() {
        // Skeleton loading göster
        this.showSkeletonLoading();
        
        await this.loadRecords();
        this.setupMessageListener();
        this.setupStorageListener();
        this.setupSearchListener();
        this.setupTrendControls();
        this.setupButtonListeners();
        this.setupTableListeners();
        this.setupExportListeners();
        this.setupClickOutside();
        this.setupTooltips();
        this.updateTrendTitle();
        
        // Dashboard'ı güncelle
        await this.updateDashboardAtomic();
        
        // Skeleton loading gizle
        this.hideSkeletonLoading();
        
        console.log('[TLX Dashboard] Initialization completed');
    }

    // Skeleton loading göster
    showSkeletonLoading() {
        this.isLoading = true;
        
        // Risk kartlarına skeleton ekle
        const riskCards = document.querySelectorAll('.risk-card, .confidence-card');
        riskCards.forEach(card => {
            const skeleton = document.createElement('div');
            skeleton.className = 'skeleton-loading';
            skeleton.innerHTML = `
                <div class="skeleton-title"></div>
                <div class="skeleton-value"></div>
                <div class="skeleton-percentage"></div>
            `;
            skeleton.style.cssText = `
                display: flex;
                flex-direction: column;
                gap: 8px;
                padding: 16px;
            `;
            
            // Skeleton animasyonu
            const skeletonElements = skeleton.querySelectorAll('div');
            skeletonElements.forEach((el, index) => {
                el.style.cssText = `
                    height: ${index === 0 ? '16px' : index === 1 ? '24px' : '12px'};
                    background: linear-gradient(90deg, #f0f0f0 25%, #e0e0e0 50%, #f0f0f0 75%);
                    background-size: 200% 100%;
                    animation: skeleton-loading 1.5s infinite;
                    border-radius: 4px;
                `;
            });
            
            // Mevcut içeriği gizle, skeleton'ı göster
            const existingContent = card.querySelector('.card-content, .card-body');
            if (existingContent) {
                existingContent.style.display = 'none';
            }
            card.appendChild(skeleton);
        });
        
        // Skeleton CSS animasyonu ekle
        this.addSkeletonCSS();
    }
    
    // Skeleton loading gizle
    hideSkeletonLoading() {
        this.isLoading = false;
        
        // Skeleton'ları kaldır
        const skeletons = document.querySelectorAll('.skeleton-loading');
        skeletons.forEach(skeleton => {
            skeleton.remove();
        });
        
        // Mevcut içeriği göster
        const existingContent = document.querySelectorAll('.card-content, .card-body');
        existingContent.forEach(content => {
            content.style.display = 'block';
        });
    }
    
    // Skeleton CSS animasyonu ekle
    addSkeletonCSS() {
        if (document.getElementById('skeleton-css')) return;
        
        const style = document.createElement('style');
        style.id = 'skeleton-css';
        style.textContent = `
            @keyframes skeleton-loading {
                0% { background-position: 200% 0; }
                100% { background-position: -200% 0; }
            }
        `;
        document.head.appendChild(style);
    }

    // Atomik veri yükleme - Race condition'ları önler
    async loadRecords() {
        try {
            // Request sequence oluştur
            const requestId = ++this.lastRequestSequence;
            this.pendingRequests.set(requestId, { status: 'loading', timestamp: Date.now() });
            
            console.log(`[TLX] Loading records with request ID: ${requestId}`);
            
            // Loglama başlat
            this.logDataConsistency('records_load_start', { requestId, previousCount: this.records.length });
            
            // Chrome extension context'inde mi kontrol et
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.runtime) {
                console.log('[TLX] Chrome extension context detected');
                const result = await chrome.storage.local.get(['tlxRecords', 'tlxSnapshotId', 'tlxDataConsistency']);
                
                // Snapshot ID kontrolü
                if (result.tlxSnapshotId && result.tlxSnapshotId.id !== this.currentSnapshotId) {
                    this.currentSnapshotId = result.tlxSnapshotId.id;
                    this.dataConsistency = result.tlxDataConsistency || this.dataConsistency;
                    console.log(`[TLX] New snapshot detected: ${this.currentSnapshotId}`);
                    
                    // Snapshot değişimi log'u
                    this.logDataConsistency('snapshot_changed', { 
                        oldSnapshotId: this.currentSnapshotId, 
                        newSnapshotId: result.tlxSnapshotId.id 
                    });
                }
                
                this.records = result.tlxRecords || [];
                console.log(`[TLX] Records loaded from chrome.storage: ${this.records.length} (Snapshot: ${this.currentSnapshotId})`);
                
                // Başarılı yükleme log'u
                this.logDataConsistency('records_load_success', { 
                    requestId, 
                    source: 'chrome_storage',
                    recordCount: this.records.length,
                    snapshotId: this.currentSnapshotId
                });
                
            } else {
                // Normal web context'inde test verisi kullan
                console.log('[TLX] Web context detected, using test records');
                
                // CRITICAL: Test verisi sadece ilk kez yüklendiğinde oluştur (refresh'te yeni veri ekleme)
                if (this.records.length === 0) {
                    console.log('[TLX] First time loading - generating test records');
                    this.records = this.getTestRecords();
                    // Test verisi için snapshot ID oluştur
                    this.currentSnapshotId = `test-${Date.now()}`;
                    this.dataConsistency.lastUpdate = new Date().toISOString();
                    this.dataConsistency.dataFreshness = 'up_to_5m';
                    
                    console.log(`[TLX] Test records generated for first time: ${this.records.length} (Snapshot: ${this.currentSnapshotId})`);
                } else {
                    console.log(`[TLX] Using existing test records: ${this.records.length} (Snapshot: ${this.currentSnapshotId}) - NO NEW DATA ADDED`);
                }
                
                // Test verisi log'u
                this.logDataConsistency('records_load_success', { 
                    requestId, 
                    source: 'test_data',
                    recordCount: this.records.length,
                    snapshotId: this.currentSnapshotId
                });
            }
            
            // Request'i tamamla
            this.pendingRequests.set(requestId, { status: 'completed', timestamp: Date.now() });
            
            // Eski request'leri temizle (5 saniyeden eski)
            this.cleanupOldRequests();
            
        } catch (error) {
            console.error('[TLX] Failed to load records:', error);
            
            // Hata log'u
            this.logDataConsistency('records_load_error', { 
                requestId: this.lastRequestSequence,
                error: error.message,
                stack: error.stack
            });
            
            // Hata durumunda sadece mevcut veri yoksa test verisi kullan
            if (this.records.length === 0) {
                this.records = this.getTestRecords();
                this.currentSnapshotId = `error-${Date.now()}`;
                console.log(`[TLX] Test records generated after error: ${this.records.length} (Snapshot: ${this.currentSnapshotId})`);
            } else {
                console.log(`[TLX] Using existing records after error: ${this.records.length} (Snapshot: ${this.currentSnapshotId})`);
            }
        }
    }
    
    // Eski request'leri temizle
    cleanupOldRequests() {
        const now = Date.now();
        const maxAge = 5000; // 5 saniye
        
        for (const [id, request] of this.pendingRequests.entries()) {
            if (now - request.timestamp > maxAge) {
                this.pendingRequests.delete(id);
            }
        }
    }
    
    // Dashboard'ı atomik olarak güncelle
    async updateDashboardAtomic() {
        const snapshotId = this.currentSnapshotId || `update-${Date.now()}`;
        console.log(`[TLX] Atomic dashboard update with snapshot: ${snapshotId}`);
        
        // CRITICAL: Mevcut veri sayısını koru
        const initialRecordCount = this.records.length;
        console.log(`[TLX] Initial record count: ${initialRecordCount}`);
        
        // Loglama başlat
        this.logDataConsistency('dashboard_update_start', { snapshotId, recordCount: this.records.length });
        
        try {
            // Tüm metrikleri tek seferde hesapla - this.records'i değiştirme
            const metrics = await this.getAtomicMetrics();
            
            // TUTARLILIK DOĞRULAMASI - UI güncellemesi öncesi
            const totalRecords = metrics.totals.total_records;
            const riskTotal = metrics.distributions.risk.low + metrics.distributions.risk.med + metrics.distributions.risk.high;
            const confidenceTotal = metrics.distributions.confidence.strong + metrics.distributions.confidence.mid + metrics.distributions.confidence.weak;
            const strategyTotal = metrics.distributions.strategy.quick + metrics.distributions.strategy.robust + metrics.distributions.strategy.ai;
            
            // Kritik tutarlılık kontrolü
            const isFullyConsistent = riskTotal === totalRecords && confidenceTotal === totalRecords && strategyTotal === totalRecords;
            
            if (!isFullyConsistent) {
                console.error(`[TLX] CRITICAL: Dashboard update consistency check failed:`, {
                    totalRecords,
                    riskTotal,
                    confidenceTotal,
                    strategyTotal,
                    riskDiff: totalRecords - riskTotal,
                    confidenceDiff: totalRecords - confidenceTotal,
                    strategyDiff: totalRecords - strategyTotal
                });
                
                // Hata popup'ı kaldırıldı - sadece console'da log
                console.error('[TLX] Critical data inconsistency detected');
                
                // Log'a kaydet
                this.logDataConsistency('dashboard_consistency_failure', {
                    snapshotId,
                    totalRecords,
                    riskTotal,
                    confidenceTotal,
                    strategyTotal,
                    discrepancies: {
                        risk: totalRecords - riskTotal,
                        confidence: totalRecords - confidenceTotal,
                        strategy: totalRecords - strategyTotal
                    }
                });
            } else {
                console.log(`[TLX] ✅ Dashboard consistency validation passed:`, {
                    totalRecords,
                    riskTotal,
                    confidenceTotal,
                    strategyTotal
                });
            }
            
            // UI'yi atomik olarak güncelle - TEK VERİ KAYNAĞI
            this.updateStatsAtomic(metrics);
            this.updateTableAtomic(metrics); // Metrics parametresi eklendi
            this.updateChartsAtomic(metrics); // Metrics parametresi eklendi
            
            // Son güncelleme zamanını kaydet
            this.dataConsistency.lastUpdate = new Date().toISOString();
            this.lastActionTimestamp = Date.now();
            
            // Güncelleme bildirimi
            this.showDataConsistencyInfo();
            
            // Başarılı güncelleme log'u
            this.logDataConsistency('dashboard_update_success', { 
                snapshotId: metrics.snapshot_id, 
                metrics: {
                    totalRecords: metrics.totals.total_records,
                    lastWeekRecords: metrics.range.last_7_days_UTC,
                    dataFreshness: metrics.data_freshness,
                    consistency: {
                        isConsistent: isFullyConsistent,
                        riskTotal,
                        confidenceTotal,
                        strategyTotal
                    }
                }
            });
            
            // CRITICAL: Veri sayısının değişmediğini doğrula
            const finalRecordCount = this.records.length;
            if (initialRecordCount !== finalRecordCount) {
                console.error(`[TLX] CRITICAL ERROR: Record count changed during atomic update! Initial: ${initialRecordCount}, Final: ${finalRecordCount}`);
                // Veri sayısını geri al
                this.records = this.records.slice(0, initialRecordCount);
                console.log(`[TLX] Record count restored to: ${this.records.length}`);
            }
            
            console.log(`[TLX] Atomic update completed for snapshot: ${snapshotId} with consistency: ${isFullyConsistent ? 'PASSED' : 'FAILED'}. Records: ${this.records.length} (unchanged)`);
            
        } catch (error) {
            console.error('[TLX] Atomic update failed:', error);
            
            // Hata durumunda da veri sayısını kontrol et
            const errorRecordCount = this.records.length;
            if (initialRecordCount !== errorRecordCount) {
                console.error(`[TLX] CRITICAL ERROR: Record count changed during error! Initial: ${initialRecordCount}, Error: ${errorRecordCount}`);
                // Veri sayısını geri al
                this.records = this.records.slice(0, initialRecordCount);
                console.log(`[TLX] Record count restored to: ${this.records.length}`);
            }
            
            // Hata log'u
            this.logDataConsistency('dashboard_update_error', { 
                snapshotId, 
                error: error.message,
                stack: error.stack
            });
            
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Dashboard update error:', error.message);
        }
    }
    
    // Tüm metrikleri tek seferde hesapla
    calculateAllMetrics() {
        console.log('[TLX] Legacy calculateAllMetrics called, redirecting to atomic system');
        return this.getAtomicMetrics();
    }
    
    // Tek kaynak gerçeklik - Tüm metrikleri tek snapshot'tan al
    async getAtomicMetrics() {
        const snapshotId = this.currentSnapshotId || `metrics-${Date.now()}`;
        const generatedAt = new Date().toISOString();
        
        // CRITICAL: Mevcut veri sayısını koru
        const initialRecordCount = this.records.length;
        console.log(`[TLX] getAtomicMetrics - Initial record count: ${initialRecordCount}`);
        
        // Tüm metrikleri tek seferde hesapla - this.records'i değiştirme
        const riskDistribution = this.calculateRiskDistribution();
        const confidenceDistribution = this.calculateConfidenceDistribution();
        const strategyDistribution = this.calculateStrategyDistribution();
        
        // TUTARLILIK DOĞRULAMASI - Kritik!
        const totalRecords = this.records.length;
        const riskTotal = riskDistribution.low + riskDistribution.med + riskDistribution.high;
        const confidenceTotal = confidenceDistribution.strong + confidenceDistribution.mid + confidenceDistribution.weak;
        const strategyTotal = strategyDistribution.quick + strategyDistribution.robust + strategyDistribution.ai;
        
        // Dağılım toplamları ile toplam kayıt sayısını karşılaştır
        if (riskTotal !== totalRecords) {
            console.warn(`[TLX] Risk distribution mismatch: ${riskTotal} vs ${totalRecords}. Fixing...`);
            // Eksik kayıtları "low" kategorisine ekle (varsayılan)
            riskDistribution.low += (totalRecords - riskTotal);
        }
        
        if (confidenceTotal !== totalRecords) {
            console.warn(`[TLX] Confidence distribution mismatch: ${confidenceTotal} vs ${totalRecords}. Fixing...`);
            // Eksik kayıtları "strong" kategorisine ekle (varsayılan)
            confidenceDistribution.strong += (totalRecords - confidenceTotal);
        }
        
        if (strategyTotal !== totalRecords) {
            console.warn(`[TLX] Strategy distribution mismatch: ${strategyTotal} vs ${totalRecords}. Fixing...`);
            // Eksik kayıtları "quick" kategorisine ekle (varsayılan)
            strategyDistribution.quick += (totalRecords - strategyTotal);
        }
        
        // Son doğrulama
        const finalRiskTotal = riskDistribution.low + riskDistribution.med + riskDistribution.high;
        const finalConfidenceTotal = confidenceDistribution.strong + confidenceDistribution.mid + confidenceDistribution.weak;
        const finalStrategyTotal = strategyDistribution.quick + strategyDistribution.robust + strategyDistribution.ai;
        
        console.log(`[TLX] Consistency validation:`, {
            totalRecords,
            riskTotal: finalRiskTotal,
            confidenceTotal: finalConfidenceTotal,
            strategyTotal: finalStrategyTotal,
            isConsistent: finalRiskTotal === totalRecords && finalConfidenceTotal === totalRecords && finalStrategyTotal === totalRecords
        });
        
        const metrics = {
            snapshot_id: snapshotId,
            generated_at: generatedAt,
            timezone: this.dataConsistency.timezone,
            range: {
                last_7_days_UTC: this.getLastWeekRecords(),
                last_30_days_UTC: this.getRecordsInDateRange(0, 30).length,
                today_UTC: this.getTodayRecords()
            },
            totals: {
                total_records: totalRecords,
                filtered_records: this.filteredRecords.length
            },
            distributions: {
                risk: riskDistribution,
                confidence: confidenceDistribution,
                strategy: strategyDistribution
            },
            data_freshness: this.dataConsistency.dataFreshness,
            version: this.dataConsistency.version,
            consistency: {
                risk_total: finalRiskTotal,
                confidence_total: finalConfidenceTotal,
                strategy_total: finalStrategyTotal,
                is_valid: finalRiskTotal === totalRecords && finalConfidenceTotal === totalRecords && finalStrategyTotal === totalRecords
            },
            // AYNI VERİ KAYNAĞI: Grafik ve tablo için aynı kayıtlar
            records_source: {
                source: 'this.records',
                count: this.records.length,
                last_updated: this.records.length > 0 ? this.records[0].ts : null,
                data_integrity: {
                    has_records: this.records.length > 0,
                    records_with_risk: this.records.filter(r => r.risk).length,
                    records_with_confidence: this.records.filter(r => r.confidence).length,
                    records_with_strategy: this.records.filter(r => r.strategy).length
                }
            }
        };
        
        // CRITICAL: Veri sayısının değişmediğini doğrula
        const finalRecordCount = this.records.length;
        if (initialRecordCount !== finalRecordCount) {
            console.error(`[TLX] CRITICAL ERROR: Record count changed in getAtomicMetrics! Initial: ${initialRecordCount}, Final: ${finalRecordCount}`);
            // Veri sayısını geri al
            this.records = this.records.slice(0, initialRecordCount);
            console.log(`[TLX] Record count restored in getAtomicMetrics to: ${this.records.length}`);
        }
        
        console.log(`[TLX] Atomic metrics generated for snapshot: ${snapshotId} with consistency validation. Records: ${this.records.length} (unchanged)`);
        return metrics;
    }
    
    // Risk dağılımını hesapla
    calculateRiskDistribution() {
        const counts = { low: 0, med: 0, high: 0 };
        
        this.records.forEach(record => {
            if (!record || !record.risk) {
                // Risk bilgisi yoksa varsayılan olarak "low" kategorisine ekle
                counts.low++;
                return;
            }
            
            const risk = record.risk.toString().toLowerCase().trim();
            if (risk === 'low' || risk === 'düşük' || risk === 'low') {
                counts.low++;
            } else if (risk === 'med' || risk === 'orta' || risk === 'medium') {
                counts.med++;
            } else if (risk === 'high' || risk === 'yüksek' || risk === 'high') {
                counts.high++;
            } else {
                // Bilinmeyen risk değeri varsa varsayılan olarak "low" kategorisine ekle
                console.warn(`[TLX] Unknown risk value: "${record.risk}", defaulting to low`);
                counts.low++;
            }
        });
        
        // Toplam kontrolü
        const total = counts.low + counts.med + counts.high;
        if (total !== this.records.length) {
            console.error(`[TLX] Risk distribution calculation error: ${total} vs ${this.records.length}`);
        }
        
        return counts;
    }
    
    // Confidence dağılımını hesapla
    calculateConfidenceDistribution() {
        const counts = { strong: 0, mid: 0, weak: 0 };
        
        this.records.forEach(record => {
            if (!record || !record.confidence) {
                // Confidence bilgisi yoksa varsayılan olarak "strong" kategorisine ekle
                counts.strong++;
                return;
            }
            
            const conf = record.confidence.toString().toLowerCase().trim();
            if (conf === 'strong' || conf === 'güçlü' || conf === 'strong') {
                counts.strong++;
            } else if (conf === 'mid' || conf === 'orta' || conf === 'medium') {
                counts.mid++;
            } else if (conf === 'weak' || conf === 'zayıf' || conf === 'weak') {
                counts.weak++;
            } else {
                // Bilinmeyen confidence değeri varsa varsayılan olarak "strong" kategorisine ekle
                console.warn(`[TLX] Unknown confidence value: "${record.confidence}", defaulting to strong`);
                counts.strong++;
            }
        });
        
        // Toplam kontrolü
        const total = counts.strong + counts.mid + counts.weak;
        if (total !== this.records.length) {
            console.error(`[TLX] Confidence distribution calculation error: ${total} vs ${this.records.length}`);
        }
        
        return counts;
    }
    
    // Strateji dağılımını hesapla
    calculateStrategyDistribution() {
        const counts = { quick: 0, robust: 0, ai: 0 };
        
        this.records.forEach(record => {
            if (!record || !record.strategy) {
                // Strategy bilgisi yoksa varsayılan olarak "quick" kategorisine ekle
                counts.quick++;
                return;
            }
            
            const strategy = record.strategy.toString().toLowerCase().trim();
            if (strategy === 'quick' || strategy === 'quick') {
                counts.quick++;
            } else if (strategy === 'robust' || strategy === 'robust') {
                counts.robust++;
            } else if (strategy === 'ai' || strategy === 'ai') {
                counts.ai++;
            } else {
                // Bilinmeyen strategy değeri varsa varsayılan olarak "quick" kategorisine ekle
                console.warn(`[TLX] Unknown strategy value: "${record.strategy}", defaulting to quick`);
                counts.quick++;
            }
        });
        
        // Toplam kontrolü
        const total = counts.quick + counts.robust + counts.ai;
        if (total !== this.records.length) {
            console.error(`[TLX] Strategy distribution calculation error: ${total} vs ${this.records.length}`);
        }
        
        return counts;
    }
    
    // İstatistikleri atomik olarak güncelle
    updateStatsAtomic(metrics) {
        // TUTARLILIK DOĞRULAMASI - UI güncellemesi öncesi
        const totalRecords = metrics.totals.total_records;
        const riskTotal = metrics.distributions.risk.low + metrics.distributions.risk.med + metrics.distributions.risk.high;
        const confidenceTotal = metrics.distributions.confidence.strong + metrics.distributions.confidence.mid + metrics.distributions.confidence.weak;
        
        // Tutarlılık kontrolü
        const isConsistent = riskTotal === totalRecords && confidenceTotal === totalRecords;
        
        if (!isConsistent) {
            console.error(`[TLX] CRITICAL: Data inconsistency detected in UI update:`, {
                totalRecords,
                riskTotal,
                confidenceTotal,
                riskDiff: totalRecords - riskTotal,
                confidenceDiff: totalRecords - confidenceTotal
            });
            
            // Kullanıcıya uyarı göster
            this.showToast(`⚠️ Veri tutarsızlığı tespit edildi! Risk: ${riskTotal}, Confidence: ${confidenceTotal}, Toplam: ${totalRecords}`, 'warning');
        }
        
        // Toplam kayıt
        const totalElement = document.getElementById('total-records');
        if (totalElement) totalElement.textContent = totalRecords;
        
        // Son 7 gün
        const last7DaysElement = document.getElementById('last-7-days');
        if (last7DaysElement) last7DaysElement.textContent = metrics.range.last_7_days_UTC;
        
        // Son 7 gün değişim
        const changeElement = document.getElementById('last-7-days-change');
        if (changeElement) changeElement.textContent = `+${metrics.range.last_7_days_UTC}`;
        
        // Risk dağılımı - TUTARLILIK DOĞRULAMASI İLE
        const riskLowElement = document.getElementById('risk-low-count');
        const riskMedElement = document.getElementById('risk-medium-count');
        const riskHighElement = document.getElementById('risk-high-count');
        
        if (riskLowElement) {
            const percentage = totalRecords > 0 ? Math.round((metrics.distributions.risk.low / totalRecords) * 100) : 0;
            riskLowElement.innerHTML = `${metrics.distributions.risk.low} <span class="percentage">(${percentage}%)</span>`;
        }
        if (riskMedElement) {
            const percentage = totalRecords > 0 ? Math.round((metrics.distributions.risk.med / totalRecords) * 100) : 0;
            riskMedElement.innerHTML = `${metrics.distributions.risk.med} <span class="percentage">(${percentage}%)</span>`;
        }
        if (riskHighElement) {
            const percentage = totalRecords > 0 ? Math.round((metrics.distributions.risk.high / totalRecords) * 100) : 0;
            riskHighElement.innerHTML = `${metrics.distributions.risk.high} <span class="percentage">(${percentage}%)</span>`;
        }
        
        // Confidence dağılımı - TUTARLILIK DOĞRULAMASI İLE
        const confStrongElement = document.getElementById('conf-strong-count');
        const confMidElement = document.getElementById('conf-medium-count');
        const confWeakElement = document.getElementById('conf-weak-count');
        
        if (confStrongElement) {
            const percentage = totalRecords > 0 ? Math.round((metrics.distributions.confidence.strong / totalRecords) * 100) : 0;
            confStrongElement.innerHTML = `${metrics.distributions.confidence.strong} <span class="percentage">(${percentage}%)</span>`;
        }
        if (confMidElement) {
            const percentage = totalRecords > 0 ? Math.round((metrics.distributions.confidence.mid / totalRecords) * 100) : 0;
            confMidElement.innerHTML = `${metrics.distributions.confidence.mid} <span class="percentage">(${percentage}%)</span>`;
        }
        if (confWeakElement) {
            const percentage = totalRecords > 0 ? Math.round((metrics.distributions.confidence.weak / totalRecords) * 100) : 0;
            confWeakElement.innerHTML = `${metrics.distributions.confidence.weak} <span class="percentage">(${percentage}%)</span>`;
        }
        
        // TUTARLILIK ÖZETİ - Console'da göster
        console.log(`[TLX Dashboard] Stats updated atomically for snapshot: ${metrics.snapshot_id}`, {
            consistency: {
                totalRecords,
                riskTotal,
                confidenceTotal,
                isConsistent,
                riskDiff: totalRecords - riskTotal,
                confidenceDiff: totalRecords - confidenceTotal
            }
        });
        
        // Son güncelleme bilgisini göster
        this.showLastUpdateInfo(metrics);
    }
    
    // Son güncelleme bilgisini göster
    showLastUpdateInfo(metrics) {
        // Her kartın altında son güncelleme bilgisi
        const updateInfo = `Son güncelleme: ${new Date(metrics.generated_at).toLocaleString('tr-TR')} (${metrics.timezone})`;
        
        // Risk kartlarına ekle
        const riskCards = document.querySelectorAll('.risk-card, .confidence-card');
        riskCards.forEach(card => {
            let updateElement = card.querySelector('.last-update-info');
            if (!updateElement) {
                updateElement = document.createElement('div');
                updateElement.className = 'last-update-info';
                updateElement.style.cssText = `
                    font-size: 11px;
                    color: #6b7280;
                    margin-top: 8px;
                    text-align: center;
                `;
                card.appendChild(updateElement);
            }
            updateElement.textContent = updateInfo;
        });
    }
    
    // Tabloyu atomik olarak güncelle - TEK VERİ KAYNAĞI
    updateTableAtomic(metrics) {
        console.log(`[TLX Dashboard] Updating table atomically with metrics:`, {
            totalRecords: metrics?.totals?.total_records || this.records.length,
            actualRecords: this.records.length,
            source: 'this.records'
        });
        
        // TUTARLILIK KONTROLÜ: Grafik ve tablo aynı kaynaktan gelmeli
        const totalRecords = metrics?.totals?.total_records || this.records.length;
        const actualRecords = this.records.length;
        
        if (totalRecords !== actualRecords) {
            console.warn(`[TLX Dashboard] Data inconsistency detected! Metrics: ${totalRecords}, Actual: ${actualRecords}`);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.warn('[TLX] Data inconsistency: Chart vs Table data mismatch');
            
            // Veriyi yeniden yükle ve tabloyu güncelle
            this.loadRecords().then(() => {
                console.log('[TLX Dashboard] Records reloaded after inconsistency');
                this.renderTableData();
            });
            return;
        }
        
        // Tabloyu güncelle
        this.renderTableData();
        console.log('[TLX Dashboard] Table updated atomically with consistent data');
    }
    
    // Tablo verilerini render et - TEK VERİ KAYNAĞI
    renderTableData() {
        const tableBody = document.getElementById('table-body');
        const emptyMessage = document.getElementById('empty-message');
        
        if (!tableBody) {
            console.error('[TLX Dashboard] Table body not found!');
            return;
        }
        
        // Tabloyu temizle
        tableBody.innerHTML = '';
        
        if (this.records.length === 0) {
            // Boş mesaj göster
            if (emptyMessage) {
                emptyMessage.style.display = 'table-row';
                tableBody.appendChild(emptyMessage);
            }
            console.log('[TLX Dashboard] No records to display');
            return;
        }
        
        // Boş mesajı gizle
        if (emptyMessage) {
            emptyMessage.style.display = 'none';
        }
        
        // Filtrelenmiş kayıtları al
        this.filteredRecords = this.filterRecords();
        
        // Sayfalama hesapla
        const startIndex = (this.currentPage - 1) * this.recordsPerPage;
        const endIndex = startIndex + this.recordsPerPage;
        const pageRecords = this.filteredRecords.slice(startIndex, endIndex);
        
        console.log(`[TLX Dashboard] Rendering ${pageRecords.length} records (page ${this.currentPage}/${Math.ceil(this.filteredRecords.length / this.recordsPerPage)})`);
        
        // Kayıtları render et
        pageRecords.forEach((record, index) => {
            const row = this.createTableRow(record, startIndex + index);
            tableBody.appendChild(row);
        });
        
        // Sayfalama güncelle
        this.updatePagination();
        
        // Toplu işlemleri güncelle
        this.updateBulkOperations();
        
        // Test verilerini yenile butonuna event listener ekle
        this.setupTestDataRefreshButton();
        
        console.log(`[TLX Dashboard] Table rendered successfully:`, {
            totalRecords: this.records.length,
            filteredRecords: this.filteredRecords.length,
            pageRecords: pageRecords.length,
            currentPage: this.currentPage,
            totalPages: Math.ceil(this.filteredRecords.length / this.recordsPerPage)
        });
    }
    
    // Grafikleri atomik olarak güncelle - TEK VERİ KAYNAĞI
    updateChartsAtomic(metrics) {
        console.log(`[TLX Dashboard] Updating charts atomically with metrics:`, {
            totalRecords: metrics?.totals?.total_records || this.records.length,
            actualRecords: this.records.length,
            source: 'this.records'
        });
        
        // TUTARLILIK KONTROLÜ: Grafik ve tablo aynı kaynaktan gelmeli
        const totalRecords = metrics?.totals?.total_records || this.records.length;
        const actualRecords = this.records.length;
        
        if (totalRecords !== actualRecords) {
            console.warn(`[TLX Dashboard] Chart-Table inconsistency! Recalculating chart data...`);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.warn('[TLX] Chart data recalculating due to inconsistency');
        }
        
        // Grafiği güncelle
        this.updateTrendChart();
        console.log('[TLX Dashboard] Charts updated atomically with consistent data');
    }
    
    // Veri tutarlılığı bilgisini göster
    showDataConsistencyInfo() {
        if (!this.dataConsistency.lastUpdate) return;
        
        const lastUpdate = new Date(this.dataConsistency.lastUpdate);
        const now = new Date();
        const diffMinutes = Math.floor((now - lastUpdate) / 60000);
        
        let freshnessText = '';
        if (diffMinutes < 1) freshnessText = 'Güncel';
        else if (diffMinutes < 5) freshnessText = `${diffMinutes} dk önce`;
        else if (diffMinutes < 60) freshnessText = `${diffMinutes} dk önce`;
        else freshnessText = `${Math.floor(diffMinutes / 60)} saat önce`;
        
        // Son güncelleme bilgisini göster (opsiyonel)
        console.log(`[TLX] Data consistency: ${freshnessText} (Snapshot: ${this.currentSnapshotId})`);
    }
    
    // Dashboard'ı yenile - Sadece mevcut veriyi yeniden göster, yeni veri ekleme
    async refreshDashboard() {
        console.log('[TLX Dashboard] Refresh clicked - refreshing existing data only');
        
        // CRITICAL: Refresh modunu aktif et - toast ve yeni kayıt eklemeyi engelle
        this.isRefreshMode = true;
        
        try {
            // Mevcut veriyi yeniden yükleme - sadece dashboard'ı güncelle
            // this.records'i değiştirme, sadece mevcut veriyi kullan
            
            // Mevcut veri sayısını log'la
            const currentRecordCount = this.records.length;
            console.log(`[TLX] Current records before refresh: ${currentRecordCount}`);
            
            // Sadece mevcut this.records ile dashboard'ı güncelle
            await this.updateDashboardAtomic();
            
            // Veri sayısının değişmediğini doğrula
            const afterRecordCount = this.records.length;
            if (currentRecordCount !== afterRecordCount) {
                console.error(`[TLX] CRITICAL ERROR: Record count changed during refresh! Before: ${currentRecordCount}, After: ${afterRecordCount}`);
                // Veri sayısını geri al
                this.records = this.records.slice(0, currentRecordCount);
            }
            
            console.log(`[TLX] Dashboard refreshed successfully with existing data only. Records: ${this.records.length} (unchanged)`);
        } catch (error) {
            console.error('[TLX Dashboard] Refresh failed:', error);
            console.error('[TLX] Refresh error:', error.message);
        } finally {
            // Refresh modunu kapat
            this.isRefreshMode = false;
            console.log('[TLX] Refresh mode disabled');
        }
    }
    
    // Bekleyen request'leri iptal et
    cancelPendingRequests() {
        for (const [id, request] of this.pendingRequests.entries()) {
            if (request.status === 'loading') {
                this.pendingRequests.set(id, { status: 'cancelled', timestamp: Date.now() });
            }
        }
        console.log('[TLX] Pending requests cancelled');
    }
    
    // Test verisi oluştur (extension context'inde değilken) - UTC tutarlılığı ile
    getTestRecords() {
        // UTC bazlı test verisi oluştur
        const now = new Date();
        const utcNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        const records = [];
        
        // Son 7 gün için test verisi oluştur
        for (let i = 0; i < 7; i++) {
            const date = new Date(utcNow);
            date.setUTCDate(utcNow.getUTCDate() - i);
            
            const dayRecords = Math.floor(Math.random() * 5) + 1; // 1-5 kayıt
            
            for (let j = 0; j < dayRecords; j++) {
                const strategies = ['quick', 'robust', 'ai'];
                const risks = ['low', 'med', 'high'];
                const confidences = ['strong', 'mid', 'weak'];
                const hosts = ['demoqa.com', 'automationpractice.com', 'the-internet.herokuapp.com'];
                
                // UTC bazlı timestamp oluştur
                const recordTime = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
                recordTime.setUTCHours(Math.floor(Math.random() * 24), Math.floor(Math.random() * 60), Math.floor(Math.random() * 60), Math.floor(Math.random() * 1000));
                
                // Locator kurallarına uygun selector'lar
                const smartSelectors = [
                    // 1. ID varsa her zaman ID kullan (Öncelik 1)
                    '#firstName',
                    '#lastName', 
                    '#email',
                    '#password',
                    '#submit',
                    '#loginButton',
                    '#searchInput',
                    
                    // 2. Data-testid attribute varsa tercih et (Öncelik 2)
                    '[data-testid="login-form"]',
                    '[data-testid="submit-button"]',
                    '[data-testid="search-input"]',
                    '[data-testid="user-email"]',
                    '[data-testid="user-password"]',
                    
                    // 3. Name attribute varsa kullan (Öncelik 3)
                    'input[name="email"]',
                    'input[name="password"]',
                    'button[name="submit"]',
                    'input[name="search"]',
                    
                    // 4. Kısa ve sabit attribute tabanlı (Öncelik 4)
                    'input[type="email"]',
                    'input[type="password"]',
                    'button[type="submit"]',
                    'input[type="text"]',
                    'a[href="/login"]',
                    
                    // 5. Basit class (son çare)
                    '.login-btn',
                    '.search-input',
                    '.submit-button'
                ];
                
                // Her kayıt için farklı host kullan
                const selectedHost = hosts[Math.floor(Math.random() * hosts.length)];
                
                records.push({
                    id: `test-${i}-${j}-${Date.now()}`,
                    ts: recordTime.toISOString(), // UTC timestamp
                    host: selectedHost, // Aynı host kullan
                    url: `https://${selectedHost}/practice`, // Aynı host ile URL
                    mode: ['click', 'input', 'select', 'navigate'][Math.floor(Math.random() * 4)],
                    strategy: strategies[Math.floor(Math.random() * strategies.length)],
                    selector: smartSelectors[Math.floor(Math.random() * smartSelectors.length)],
                    matches: Math.random() > 0.3 ? 1 : Math.floor(Math.random() * 3) + 1,
                    score: (Math.random() * 0.3) + 0.7, // 0.7-1.0 arası
                    confidence: confidences[Math.floor(Math.random() * confidences.length)],
                    risk: risks[Math.floor(Math.random() * risks.length)],
                    tag: ['button', 'input', 'a', 'div', 'span'][Math.floor(Math.random() * 5)],
                    text: ['Login', 'Submit', 'Search', 'Delete', 'Add', 'Edit', 'Save', 'Cancel'][Math.floor(Math.random() * 8)],
                    version: '3.9.0'
                });
            }
        }
        
        console.log(`[TLX] Test records generated with UTC consistency: ${records.length} records`);
        return records;
    }

    // Message listener kur - MV3 Event Sistemi
    setupMessageListener() {
        // Chrome extension context'inde mi kontrol et
        if (typeof chrome !== 'undefined' && chrome.runtime) {
            chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
                console.log('[TLX Dashboard] Message received:', message);
                
                switch (message.type) {
                    case 'TLX_RECORD_PUSH':
                        this.handleRecordPush(message);
                        break;
                    case 'TLX_TOAST':
                        // CRITICAL: Tüm toast mesajları kullanıcı tercihi ile kaldırıldı
                        console.log('[TLX Dashboard] Toast blocked for all actions - user preference:', message.title);
                        break;
                    case 'TLX_DASHBOARD_UPDATE':
                        this.handleDashboardUpdate(message);
                        break;
                    default:
                        console.log('[TLX Dashboard] Unknown message type:', message.type);
                }
            });
            console.log('[TLX Dashboard] Chrome extension message listener setup completed');
        } else {
            console.log('[TLX Dashboard] Not in Chrome extension context, skipping message listener');
        }
    }

    // Optimistic kayıt ekleme
    handleRecordPush(message) {
        console.log('[TLX Dashboard] Record push received:', message);
        
        if (message.records && Array.isArray(message.records)) {
            message.records.forEach(record => {
                this.optimisticRecords.set(record.id, record);
                this.addOptimisticRecord(record);
            });
        }
    }

    // Geçici kayıt ekleme (UI güncelleme)
    addOptimisticRecord(record) {
        this.records.unshift(record);
        this.updateDashboardOptimistic();
        
        // Anlık bildirim göster
        this.showActionPopup(`Yeni kayıt: ${record.strategy}`, 'success');
        
        console.log('[TLX Dashboard] Optimistic record added:', record.id);
    }

    // Storage listener kur - Resmi veri senkronizasyonu
    setupStorageListener() {
        // Chrome extension context'inde mi kontrol et
        if (typeof chrome !== 'undefined' && chrome.storage) {
            chrome.storage.onChanged.addListener((changes, namespace) => {
                console.log('[TLX Dashboard] Storage changed:', changes, namespace);
                
                if (namespace === 'local' && changes.tlxRecords) {
                    const newRecords = changes.tlxRecords.newValue || [];
                    console.log('[TLX Dashboard] Official records updated:', newRecords.length);
                    this.mergeOptimisticRecords(newRecords);
                    this.updateDashboardOfficial();
                }
            });
            console.log('[TLX Dashboard] Chrome extension storage listener setup completed');
        } else {
            console.log('[TLX Dashboard] Not in Chrome extension context, skipping storage listener');
        }
    }

    // Geçici kayıtları resmi verilerle birleştir
    mergeOptimisticRecords(officialRecords) {
        console.log('[TLX Dashboard] Merging optimistic records...');
        this.optimisticRecords.clear();
        this.records = officialRecords;
        console.log('[TLX Dashboard] Records merged, total:', this.records.length);
    }

    // Dashboard güncelleme - Optimistic (anında)
    updateDashboardOptimistic() {
        console.log('[TLX Dashboard] Optimistic update with', this.records.length, 'records');
        // Optimistic güncelleme için atomik sistem kullan
        this.updateDashboardAtomic();
    }

    // Dashboard güncelleme - Resmi (storage'dan)
    updateDashboardOfficial() {
        console.log('[TLX Dashboard] Official update with', this.records.length, 'records');
        // Resmi güncelleme için atomik sistem kullan
        this.updateDashboardAtomic();
    }

    // Dashboard'ı güncelle (legacy - atomik sisteme yönlendir)
    updateDashboard() {
        console.log('[TLX Dashboard] Legacy updateDashboard called, redirecting to atomic system');
        this.updateDashboardAtomic();
    }

    // İstatistikleri güncelle (legacy - atomik sisteme yönlendir)
    updateStats() {
        console.log('[TLX Dashboard] Legacy updateStats called, redirecting to atomic system');
        const metrics = this.calculateAllMetrics();
        this.updateStatsAtomic(metrics);
    }

    // Tabloyu güncelle (legacy - atomik sisteme yönlendir)
    updateTable() {
        console.log('[TLX Dashboard] Legacy updateTable called, redirecting to atomic system');
        this.updateTableAtomic();
    }

    // Grafikleri güncelle (legacy - atomik sisteme yönlendir)
    updateCharts() {
        console.log('[TLX Dashboard] Legacy updateCharts called, redirecting to atomic system');
        this.updateChartsAtomic();
    }

    // Son 7 günün kayıtlarını getir - UTC tutarlılığı ile
    getLastWeekRecords() {
        // UTC bazlı gün hesaplama
        const now = new Date();
        const utcNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        
        // 7 gün öncesi UTC
        const oneWeekAgo = new Date(utcNow);
        oneWeekAgo.setUTCDate(utcNow.getUTCDate() - 7);
        
        // Gün başlangıcı (00:00:00 UTC)
        const weekStart = new Date(Date.UTC(oneWeekAgo.getUTCFullYear(), oneWeekAgo.getUTCMonth(), oneWeekAgo.getUTCDate()));
        
        // Gün sonu (23:59:59.999 UTC)
        const weekEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
        
        const lastWeekRecords = this.records.filter(record => {
            const recordDate = new Date(record.ts);
            return recordDate >= weekStart && recordDate <= weekEnd;
        }).length;
        
        console.log(`[TLX] Last week records: ${lastWeekRecords} (UTC range: ${weekStart.toISOString()} to ${weekEnd.toISOString()})`);
        
        return lastWeekRecords;
    }
    
    // Bugünün kayıtlarını getir - UTC tutarlılığı ile
    getTodayRecords() {
        const now = new Date();
        
        // Bugünün başlangıcı UTC (00:00:00)
        const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        
        // Bugünün sonu UTC (23:59:59.999)
        const todayEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
        
        const todayRecords = this.records.filter(record => {
            const recordDate = new Date(record.ts);
            return recordDate >= todayStart && recordDate <= todayEnd;
        }).length;
        
        console.log(`[TLX] Today's records: ${todayRecords} (UTC range: ${todayStart.toISOString()} to ${todayEnd.toISOString()})`);
        
        return todayRecords;
    }
    
    // Belirli gün aralığındaki kayıtları getir - UTC tutarlılığı ile
    getRecordsInDateRange(startDays, endDays) {
        const now = new Date();
        
        // Başlangıç günü UTC
        const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        startDate.setUTCDate(startDate.getUTCDate() - startDays);
        
        // Bitiş günü UTC
        const endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        endDate.setUTCDate(endDate.getUTCDate() - endDays);
        
        // Gün başlangıcı (00:00:00 UTC)
        const rangeStart = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
        
        // Gün sonu (23:59:59.999 UTC)
        const rangeEnd = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate(), 23, 59, 59, 999));
        
        const rangeRecords = this.records.filter(record => {
            const recordDate = new Date(record.ts);
            return recordDate >= rangeStart && recordDate <= rangeEnd;
        });
        
        console.log(`[TLX] Records in range (${startDays}-${endDays} days ago): ${rangeRecords.length} (UTC range: ${rangeStart.toISOString()} to ${rangeEnd.toISOString()})`);
        
        return rangeRecords;
    }

    // Tabloyu güncelle
    updateTable() {
        console.log('[TLX Dashboard] Updating table with', this.records.length, 'records');
        
        const tableBody = document.getElementById('table-body');
        const emptyMessage = document.getElementById('empty-message');
        
        if (!tableBody) return;
        
        // Tabloyu temizle
        tableBody.innerHTML = '';
        
        if (this.records.length === 0) {
            // Boş mesaj göster
            if (emptyMessage) {
                emptyMessage.style.display = 'table-row';
                tableBody.appendChild(emptyMessage);
            }
            return;
        }
        
        // Boş mesajı gizle
        if (emptyMessage) {
            emptyMessage.style.display = 'none';
        }
        
        // Filtrelenmiş kayıtları al
        this.filteredRecords = this.filterRecords();
        
        // Sayfalama hesapla
        const startIndex = (this.currentPage - 1) * this.recordsPerPage;
        const endIndex = startIndex + this.recordsPerPage;
        const pageRecords = this.filteredRecords.slice(startIndex, endIndex);
        
        // Kayıtları render et
        pageRecords.forEach((record, index) => {
            const row = this.createTableRow(record, startIndex + index);
            tableBody.appendChild(row);
        });
        
        // Sayfalama güncelle
        this.updatePagination();
    }

    // Kayıtları filtrele
    filterRecords() {
        return this.records;
    }

    // Tablo satırı oluştur - Yeni tasarım ile
    createTableRow(record, index) {
        const row = document.createElement('tr');
        row.className = 'table-row';
        
        // Tarih formatla - "15:57 — 21.08.2025" formatı
        const date = new Date(record.ts);
        const time = date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
        const dateStr = date.toLocaleDateString('tr-TR');
        const formattedDate = `${time} — ${dateStr}`;
        
        // Risk ve Confidence chip'leri
        const riskChip = this.createRiskChip(record.risk);
        const confidenceChip = this.createConfidenceChip(record.confidence);
        
        // MatchCount
        const matchCount = record.matches || 1;
        const matchCountHtml = this.createMatchCountCell(matchCount);
        
        // Selector cell - tooltip ile
        const selectorCell = this.createSelectorCell(record.selector);
        
        row.innerHTML = `
            <td class="checkbox-cell">
                <input type="checkbox" class="record-checkbox" data-index="${index}">
            </td>
            <td class="date-cell">${formattedDate}</td>
            <td class="host-cell">${record.host || 'N/A'}</td>
            <td class="mode-cell">${record.mode || record.strategy || 'N/A'}</td>
            <td class="selector-cell">${selectorCell}</td>
            <td class="risk-confidence-cell">
                ${riskChip}
                ${confidenceChip}
            </td>
            <td class="match-count-cell">${matchCountHtml}</td>
            <td class="actions-cell">
                <div class="action-buttons">
                    <button class="btn btn-primary btn-sm copy-record-btn" data-selector="${record.selector}">
                        <span class="btn-icon">📋</span>
                        Kopyala
                    </button>
                    <button class="btn btn-minimal detail-btn" data-index="${index}" title="Kayıt detaylarını görüntüle">
                        <span class="btn-icon">ℹ️</span>
                    </button>
                </div>
            </td>
        `;
        
        // Event listener'ları ekle
        this.setupRowEventListeners(row, record, index);
        
        return row;
    }
    
    // Risk chip'i oluştur
    createRiskChip(risk) {
        const riskMap = {
            'low': { label: 'Düşük', color: '#28a745', icon: '🛡️' },
            'med': { label: 'Orta', color: '#ffc107', icon: '⚠️' },
            'high': { label: 'Yüksek', color: '#dc3545', icon: '🚫' },
            'düşük': { label: 'Düşük', color: '#28a745', icon: '🛡️' },
            'orta': { label: 'Orta', color: '#ffc107', icon: '⚠️' },
            'yüksek': { label: 'Yüksek', color: '#dc3545', icon: '🚫' }
        };
        
        const riskInfo = riskMap[risk?.toLowerCase()] || riskMap['med'];
        
        return `
            <span class="risk-chip" style="background-color: ${riskInfo.color}; color: white;">
                <span class="chip-icon">${riskInfo.icon}</span>
                <span class="chip-label">${riskInfo.label}</span>
            </span>
        `;
    }
    
    // Confidence chip'i oluştur
    createConfidenceChip(confidence) {
        const confMap = {
            'strong': { label: 'Güçlü', color: '#007bff', icon: '🎯' },
            'mid': { label: 'Orta', color: '#6c757d', icon: '⭕' },
            'weak': { label: 'Zayıf', color: '#e74c3c', icon: '🎯❌' },
            'güçlü': { label: 'Güçlü', color: '#007bff', icon: '🎯' },
            'orta': { label: 'Orta', color: '#6c757d', icon: '⭕' },
            'zayıf': { label: 'Zayıf', color: '#e74c3c', icon: '🎯❌' }
        };
        
        const confInfo = confMap[confidence?.toLowerCase()] || confMap['mid'];
        
        return `
            <span class="confidence-chip" style="background-color: ${confInfo.color}; color: white;">
                <span class="chip-label">${confInfo.label}</span>
            </span>
        `;
    }
    
    // MatchCount cell'i oluştur
    createMatchCountCell(matchCount) {
        const matchClass = matchCount === 1 ? 'match-success' : matchCount === 0 ? 'match-error' : 'match-warning';
        const tooltip = matchCount > 1 ? `Bu selector ${matchCount} öğe eşleştiriyor` : '';
        
        return `
            <span class="match-count ${matchClass}" title="${tooltip}">
                ${matchCount}
                ${matchCount > 1 ? '<span class="match-info-icon" title="Bu selector birden fazla öğe eşleştiriyor">❓</span>' : ''}
            </span>
        `;
    }
    
    // Selector cell'i oluştur
    createSelectorCell(selector) {
        const truncated = this.truncateText(selector, 40);
        console.log('[TLX Debug] Selector cell created:', { original: selector, truncated: truncated });
        return `
            <div class="selector-content" title="${selector}">
                <span class="selector-text">${truncated}</span>
                ${selector.length > 40 ? '<span class="selector-ellipsis">...</span>' : ''}
            </div>
        `;
    }
    
    // Satır event listener'larını kur
    setupRowEventListeners(row, record, index) {
        // Checkbox event listener
        const checkbox = row.querySelector('.record-checkbox');
        if (checkbox) {
            checkbox.addEventListener('change', () => {
                this.updateSelectAllCheckbox();
            });
        }
        
        // Kopyala butonu event listener
        const copyBtn = row.querySelector('.copy-record-btn');
        if (copyBtn) {
            copyBtn.addEventListener('click', () => {
                this.copyRecordFromTable(record.selector);
            });
        }
        
        // Detay butonu event listener
        const detailBtn = row.querySelector('.detail-btn');
        if (detailBtn) {
            detailBtn.addEventListener('click', () => {
                this.showDetailModal(record);
            });
        }
    }
    
    // Tablo satırından selector kopyala
    copyRecordFromTable(selector) {
        try {
            navigator.clipboard.writeText(selector).then(() => {
                console.log('[TLX Dashboard] Selector copied from table:', selector);
                // Kopyalama onayı göster
                this.showCopyConfirmation(selector);
            }).catch(err => {
                console.error('[TLX Dashboard] Clipboard write failed:', err);
                // Fallback kopyalama
                this.fallbackCopy(selector);
            });
        } catch (error) {
            console.error('[TLX Dashboard] Copy operation failed:', error);
            // Fallback kopyalama
            this.fallbackCopy(selector);
        }
    }
    
    // Kopyalama onayı göster - Yeni tasarım ile
    showCopyConfirmation(selector) {
        // Mevcut popup'ları temizle
        const existingPopup = document.querySelector('.copy-confirmation-popup');
        if (existingPopup) {
            existingPopup.remove();
        }
        
        // Popup oluştur
        const popup = document.createElement('div');
        
        // Rastgele pastel renk varyasyonu seç
        const variants = ['', 'variant-1', 'variant-2', 'variant-3'];
        const randomVariant = variants[Math.floor(Math.random() * variants.length)];
        
        popup.className = `copy-confirmation-popup ${randomVariant}`;
        popup.innerHTML = `
            <div class="popup-content">
                <span class="popup-icon">✅</span>
                <span class="popup-text">Selector kopyalandı!</span>
                <button class="popup-close">×</button>
            </div>
        `;
        
        // Popup'ı sayfaya ekle
        document.body.appendChild(popup);
        
        // Popup pozisyonunu ayarla - ekranın üst kısmında
        popup.style.position = 'fixed';
        popup.style.left = '50%';
        popup.style.top = '80px';
        popup.style.transform = 'translateX(-50%)';
        popup.style.zIndex = '1000';
        
        // Close butonu event listener
        const closeBtn = popup.querySelector('.popup-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                popup.remove();
            });
        }
        
        // 3 saniye sonra otomatik kapat
        setTimeout(() => {
            if (popup.parentNode) {
                popup.remove();
            }
        }, 3000);
        
        // Popup CSS'ini ekle
        this.addCopyConfirmationCSS();
    }

    // Risk etiketini getir - Kısa versiyon
    getRiskLabel(risk) {
        const riskMap = {
            'low': 'DÜŞÜK',
            'med': 'ORTA', 
            'high': 'YÜKSEK',
            'düşük': 'DÜŞÜK',
            'orta': 'ORTA',
            'yüksek': 'YÜKSEK'
        };
        return riskMap[risk?.toLowerCase()] || 'ORTA';
    }
    
    // Confidence etiketini getir - Kısa versiyon
    getConfidenceLabel(confidence) {
        const confMap = {
            'strong': 'GÜÇLÜ',
            'mid': 'ORTA',
            'weak': 'ZAYIF',
            'güçlü': 'GÜÇLÜ',
            'orta': 'ORTA',
            'zayıf': 'ZAYIF'
        };
        return confMap[confidence?.toLowerCase()] || 'ORTA';
    }

    // Risk CSS sınıfını getir
    getRiskClass(risk) {
        const riskMap = {
            'low': 'low',
            'med': 'med',
            'high': 'high',
            'düşük': 'low',
            'orta': 'med',
            'yüksek': 'high'
        };
        return riskMap[risk?.toLowerCase()] || 'med';
    }
    
    // Confidence CSS sınıfını getir
    getConfidenceClass(confidence) {
        const confMap = {
            'strong': 'strong',
            'mid': 'mid',
            'weak': 'weak',
            'güçlü': 'strong',
            'orta': 'mid',
            'zayıf': 'weak'
        };
        return confMap[confidence?.toLowerCase()] || 'mid';
    }

    // Metni kısalt
    truncateText(text, maxLength) {
        if (!text) return 'N/A';
        return text.length > maxLength ? text.substring(0, maxLength) + '...' : text;
    }

    // Sayfalama güncelle
    updatePagination() {
        const pagination = document.getElementById('pagination');
        const paginationInfo = document.getElementById('pagination-info');
        
        if (this.filteredRecords.length === 0) {
            if (pagination) pagination.style.display = 'none';
            return;
        }
        
        if (pagination) pagination.style.display = 'flex';
        
        // Bilgi metnini güncelle
        const totalRecords = this.filteredRecords.length;
        const startIndex = (this.currentPage - 1) * this.recordsPerPage + 1;
        const endIndex = Math.min(this.currentPage * this.recordsPerPage, totalRecords);
        
        if (paginationInfo) {
            paginationInfo.textContent = `${startIndex}-${endIndex} / ${totalRecords} kayıt gösteriliyor`;
        }
    }

    // Arama listener kur
    setupSearchListener() {
        const searchInput = document.getElementById('search-input');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                this.performSearch(e.target.value);
            });
        }
        console.log('[TLX Dashboard] Search listener setup completed');
    }

    // Arama yap
    performSearch(query) {
        console.log('[TLX Dashboard] Search query:', query);
    }

    // Grafikleri güncelle
    updateCharts() {
        this.updateTrendChart();
    }

    // Trend grafiğini güncelle - Geliştirilmiş versiyon
    updateTrendChart() {
        try {
            const canvas = document.getElementById('trend-chart');
            if (!canvas) {
                console.warn('[TLX Dashboard] Trend chart canvas not found');
                return;
            }
            
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                console.error('[TLX Dashboard] Failed to get canvas context');
                return;
            }
            
            const width = canvas.width;
            const height = canvas.height;
            
            // Canvas'ı temizle
            ctx.clearRect(0, 0, width, height);
            
            // Arka plan
            ctx.fillStyle = '#F9FAFB';
            ctx.fillRect(0, 0, width, height);
            
            if (this.records.length === 0) {
                // Veri yoksa boş durum ekranı göster
                this.showEmptyState();
                return;
            }
            
            // Canvas'ı göster, empty state'i gizle
            this.hideEmptyState();
            
            // Aktif periyodu al
            const activeButton = document.querySelector('.trend-controls .active');
            const days = activeButton ? parseInt(activeButton.dataset.period) : 7;
            
            // Grafik verilerini hazırla
            let chartData = this.getTrendChartDataWithCache(days);
            
            // Y-ekseni ölçekleme
            const yScale = this.calculateYScaleOptimized(chartData);
            
            // Grid ve eksenleri çiz
            this.drawGridAndAxesOptimized(ctx, width, height, days, yScale);
            
            // Ana trend çizgisi
            this.drawMainTrendLine(ctx, width, height, chartData, yScale);
            
            // Veri noktaları
            this.drawDataPointsOptimized(ctx, width, height, chartData, yScale, days);
            
            console.log('[TLX Dashboard] Trend chart updated with', chartData.length, 'data points');
            
        } catch (error) {
            console.error('[TLX Dashboard] Error updating trend chart:', error);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Chart update error:', error.message);
            this.showErrorState();
        }
    }
    
    // Önbellekli trend grafik verisi al
    getTrendChartDataWithCache(days) {
        const cacheKey = `trend-${days}-${Math.floor(Date.now() / this.cacheExpiry)}`;
        
        if (this.chartCache.has(cacheKey)) {
            return this.chartCache.get(cacheKey);
        }
        
        const data = this.getTrendChartData(days);
        this.chartCache.set(cacheKey, data);
        
        // Önbellek boyutunu kontrol et
        if (this.chartCache.size > 10) {
            const firstKey = this.chartCache.keys().next().value;
            this.chartCache.delete(firstKey);
        }
        
        return data;
    }
    
    // Önbellekli önceki dönem verisi al
    getPreviousPeriodDataWithCache(days) {
        const cacheKey = `previous-${days}-${Math.floor(Date.now() / this.cacheExpiry)}`;
        
        if (this.chartCache.has(cacheKey)) {
            return this.chartCache.get(cacheKey);
        }
        
        const data = this.getPreviousPeriodData(days);
        this.chartCache.set(cacheKey, data);
        
        return data;
    }
    
    // Y-ekseni ölçekleme hesapla - Yeni tasarım kuralı
    calculateYScaleOptimized(chartData) {
        if (chartData.length === 0) return { min: 0, max: 10, step: 2 };
        
        const maxValue = Math.max(...chartData.map(d => d.count));
        const minValue = 0;
        
        // Yeni tasarım kuralı: max = ceil(maxValue * 1.15)
        const yMax = Math.max(Math.ceil(maxValue * 1.15), 50);
        const yMin = 0;
        
        // Step hesapla (5-6 adım)
        const range = yMax - yMin;
        const step = Math.ceil(range / 5);
        
        return {
            min: yMin,
            max: yMax,
            step: step,
            hasOverflow: maxValue > yMax,
            overflowValue: maxValue
        };
    }
    
    // Grid ve eksenleri çiz - Optimize edilmiş
    drawGridAndAxesOptimized(ctx, width, height, days, yScale) {
        // Sadece yatay grid çizgileri (yeni tasarım kuralı)
        ctx.strokeStyle = '#e9ecef';
        ctx.lineWidth = 1;
        
        // Yatay grid çizgileri (5-6 adım)
        for (let i = 0; i <= 5; i++) {
            const y = height * 0.1 + (i * height * 0.8 / 5);
            ctx.beginPath();
            ctx.moveTo(width * 0.1, y);
            ctx.lineTo(width * 0.9, y);
            ctx.stroke();
        }
        
        // Dikey grid çizgileri KAPALI (yeni tasarım kuralı)
        
        // Y-ekseni etiketleri
        ctx.fillStyle = '#6B7280';
        ctx.font = '13px Arial';
        ctx.textAlign = 'right';
        for (let i = 0; i <= 5; i++) {
            const y = height * 0.9 - (i * height * 0.8 / 5);
            const value = Math.round((yScale.max * i) / 5);
            ctx.fillText(value.toString(), width * 0.08, y + 4);
        }
        
        // X-ekseni etiketleri (yeni tasarım kuralı)
        ctx.textAlign = 'center';
        ctx.fillStyle = '#6B7280';
        ctx.font = '13px Arial';
        
        if (days === 7) {
            // 7 gün: her gün etiket
            const xStep = width * 0.8 / 6; // 6 adım (0-6)
            for (let i = 0; i <= 6; i++) {
                const x = width * 0.1 + (i * xStep);
                const date = new Date();
                date.setDate(date.getDate() - (6 - i));
                const label = date.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
                ctx.fillText(label, x, height * 0.95);
            }
        } else {
            // 30 gün: 2-3 günde bir etiket (maksimum 10 etiket)
            const labelInterval = Math.ceil(days / 10);
            const xStep = width * 0.8 / (days - 1);
            
            for (let i = 0; i < days; i += labelInterval) {
                const x = width * 0.1 + (i * xStep);
                const date = new Date();
                date.setDate(date.getDate() - (days - 1 - i));
                const label = date.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
                ctx.fillText(label, x, height * 0.95);
            }
        }
    }
    
    // Veri noktaları - Optimize edilmiş
    drawDataPointsOptimized(ctx, width, height, chartData, yScale, days) {
        if (chartData.length === 0) return;
        
        const xStep = width * 0.8 / (chartData.length - 1);
        
        chartData.forEach((data, index) => {
            const x = width * 0.1 + (index * xStep);
            const y = height * 0.9 - (data.count * height * 0.8 / yScale.max);
            
            // Son nokta vurgusu
            const isLastPoint = index === chartData.length - 1;
            const radius = isLastPoint ? 6 : 4;
            
            // Nokta çiz - yeni renk #22C55E
            ctx.fillStyle = '#22C55E';
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, 2 * Math.PI);
            ctx.fill();
            
            // Son nokta için ek vurgu
            if (isLastPoint) {
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 2;
                ctx.stroke();
                
                // "Bugün/Dün" etiketi
                const date = new Date();
                const yesterday = new Date();
                yesterday.setDate(yesterday.getDate() - 1);
                const isToday = data.fullDate.toDateString() === date.toDateString();
                const isYesterday = data.fullDate.toDateString() === yesterday.toDateString();
                
                if (isToday || isYesterday) {
                    const label = isToday ? 'Bugün' : 'Dün';
                    ctx.fillStyle = '#22C55E';
                    ctx.font = 'bold 12px Arial';
                    ctx.textAlign = 'center';
                    ctx.fillText(label, x, y - 15);
                }
            }
        });
    }
    
    // Legend çiz - Optimize edilmiş
    drawLegendOptimized(ctx, width, height, useMovingAverage) {
        // Tek seri varsa legend gizli (yeni tasarım kuralı)
        // Legend kaldırıldı
    }
    
    // Canvas tooltip kurulumu - Geliştirilmiş
    setupCanvasTooltip() {
        const canvas = document.getElementById('trend-chart');
        if (!canvas) return;
        
        const tooltip = document.createElement('div');
        tooltip.id = 'chart-tooltip';
        tooltip.style.cssText = `
            position: absolute;
            background: #1F2937;
            color: #FFFFFF;
            padding: 8px 12px;
            border-radius: 6px;
            font-size: 12px;
            pointer-events: none;
            z-index: 1000;
            display: none;
            white-space: nowrap;
            box-shadow: 0 2px 6px rgba(0,0,0,0.15);
            border: 1px solid rgba(255, 255, 255, 0.1);
        `;
        
        canvas.parentNode.appendChild(tooltip);
        
        // Mouse move event - gecikme yok
        canvas.addEventListener('mousemove', (e) => {
            this.handleCanvasMouseMoveOptimized(e, tooltip);
        });
        
        // Mouse leave event
        canvas.addEventListener('mouseleave', () => {
            tooltip.style.display = 'none';
        });
    }
    
    // Canvas mouse move handler - Geliştirilmiş
    handleCanvasMouseMoveOptimized(e, tooltip) {
        const canvas = e.target;
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        
        // Aktif periyodu al
        const activeButton = document.querySelector('.trend-controls .active');
        const days = activeButton ? parseInt(activeButton.dataset.period) : 7;
        
        // Grafik verilerini al
        const chartData = this.getTrendChartDataWithCache(days);
        
        if (chartData.length === 0) return;
        
        // X koordinatını veri indeksine çevir
        const canvasWidth = canvas.width;
        const xStep = canvasWidth * 0.8 / (chartData.length - 1);
        const startX = canvasWidth * 0.1;
        
        let dataIndex = -1;
        for (let i = 0; i < chartData.length; i++) {
            const dataX = startX + (i * xStep);
            if (Math.abs(x - dataX) < xStep / 2) {
                dataIndex = i;
                break;
            }
        }
        
        if (dataIndex >= 0 && dataIndex < chartData.length) {
            const data = chartData[dataIndex];
            const date = new Date();
            date.setDate(date.getDate() - (days - 1 - dataIndex));
            
            // Kısa tooltip formatı: Tarih (gg/aa), değer (adet)
            const dateLabel = date.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
            tooltip.innerHTML = `${dateLabel} - ${data.count} adet`;
            
            tooltip.style.display = 'block';
            tooltip.style.left = (e.clientX + 10) + 'px';
            tooltip.style.top = (e.clientY - 30) + 'px';
        } else {
            tooltip.style.display = 'none';
        }
    }
    
    // Trend periyodu değiştir - Geliştirilmiş
    switchTrendPeriod(days) {
        console.log('[TLX Dashboard] Switching trend period to:', days);
        
        const trendControls = document.querySelectorAll('.trend-controls button');
        trendControls.forEach(btn => btn.classList.remove('active'));
        
        const clickedButton = document.querySelector(`[data-period="${days}"]`);
        if (clickedButton) {
            clickedButton.classList.add('active');
        }
        
        const titleElement = document.getElementById('trend-title');
        if (titleElement) {
            titleElement.textContent = `Son ${days} Gün – Yeni Kayıt (adet)`;
            console.log('[TLX Dashboard] Trend title updated to:', `Son ${days} Gün – Yeni Kayıt (adet)`);
        }
        
        // Local storage'a kaydet
        this.saveTrendPeriod(days);
        
        // Loading spinner göster
        this.showTrendLoading();
        
        // Grafiği güncelle (600ms delay ile)
        setTimeout(() => {
            this.updateTrendChart();
            this.hideTrendLoading();
        }, 600);
    }
    
    // Moving average toggle - Geliştirilmiş
    setupMovingAverageToggle() {
        // Moving average toggle kaldırıldı (yeni tasarım kuralı)
    }
    
    // Moving average hesapla
    calculateMovingAverage(data, windowSize = 3) {
        if (data.length < windowSize) return data;
        
        const result = [];
        
        for (let i = 0; i < data.length; i++) {
            if (i < windowSize - 1) {
                result.push(data[i]);
            } else {
                const sum = data.slice(i - windowSize + 1, i + 1).reduce((acc, val) => acc + val.count, 0);
                result.push({
                    ...data[i],
                    count: Math.round(sum / windowSize)
                });
            }
        }
        
        return result;
    }
    
    // Boş durum ekranı göster
    showEmptyState() {
        const canvas = document.getElementById('trend-chart');
        const loadingState = document.getElementById('chart-loading');
        const emptyState = document.getElementById('chart-empty-state');
        
        if (!canvas) return;
        
        // Canvas ve loading'i gizle, empty state'i göster
        canvas.style.display = 'none';
        if (loadingState) loadingState.style.display = 'none';
        if (emptyState) emptyState.style.display = 'flex';
    }
    
    // Boş durum ekranı gizle
    hideEmptyState() {
        const canvas = document.getElementById('trend-chart');
        const emptyState = document.getElementById('chart-empty-state');
        
        if (!canvas) return;
        
        // Canvas'ı göster, empty state'i gizle
        canvas.style.display = 'block';
        if (emptyState) emptyState.style.display = 'none';
    }
    
    // Hata durumu ekranı göster
    showErrorState() {
        const canvas = document.getElementById('trend-chart');
        const loadingState = document.getElementById('chart-loading');
        const emptyState = document.getElementById('chart-empty-state');
        const errorState = document.getElementById('chart-error-state');
        
        if (!canvas) return;
        
        // Canvas ve loading'i gizle, error state'i göster
        canvas.style.display = 'none';
        if (loadingState) loadingState.style.display = 'none';
        if (emptyState) emptyState.style.display = 'none';
        if (errorState) errorState.style.display = 'flex';
    }

    // Hata durumu ekranı gizle
    hideErrorState() {
        const canvas = document.getElementById('trend-chart');
        const errorState = document.getElementById('chart-error-state');
        
        if (!canvas) return;
        
        // Canvas'ı göster, error state'i gizle
        canvas.style.display = 'block';
        if (errorState) errorState.style.display = 'none';
    }
    
    // Önceki dönem karşılaştırma çizgisi
    drawComparisonLine(ctx, width, height, previousData, yScale, color) {
        if (previousData.length === 0) return;
        
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        
        const xStep = width * 0.8 / (previousData.length - 1);
        
        ctx.beginPath();
        previousData.forEach((data, index) => {
            const x = width * 0.1 + (index * xStep);
            const y = height * 0.9 - (data.count * height * 0.8 / yScale.max);
            
            if (index === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        });
        
        ctx.stroke();
        ctx.setLineDash([]);
    }
    
    // Moving average çizgisi
    drawMovingAverageLine(ctx, width, height, chartData, yScale) {
        if (chartData.length < 3) return;
        
        ctx.strokeStyle = '#ff6b35';
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 3]);
        
        const xStep = width * 0.8 / (chartData.length - 1);
        
        ctx.beginPath();
        chartData.forEach((data, index) => {
            const x = width * 0.1 + (index * xStep);
            const y = height * 0.9 - (data.count * height * 0.8 / yScale.max);
            
            if (index === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        });
        
        ctx.stroke();
        ctx.setLineDash([]);
    }
    
    // Ana trend çizgisi
    drawMainTrendLine(ctx, width, height, chartData, yScale) {
        if (chartData.length === 0) return;
        
        ctx.strokeStyle = '#22C55E';
        ctx.lineWidth = 3; // 2.5-3px kalınlık
        ctx.beginPath();
        
        const xStep = width * 0.8 / (chartData.length - 1);
        
        chartData.forEach((data, index) => {
            const x = width * 0.1 + (index * xStep);
            const y = height * 0.9 - (data.count * height * 0.8 / yScale.max);
            
            if (index === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        });
        
        ctx.stroke();
    }
    
    // Taşma rozetleri
    drawOverflowBadges(ctx, width, height, chartData, yScale) {
        if (!yScale.hasOverflow) return;
        
        const xStep = width * 0.8 / (chartData.length - 1);
        
        chartData.forEach((data, index) => {
            if (data.count > yScale.max) {
                const x = width * 0.1 + (index * xStep);
                const y = height * 0.1; // Üst kenar
                
                // + rozeti
                ctx.fillStyle = '#dc3545';
                ctx.beginPath();
                ctx.arc(x, y, 8, 0, 2 * Math.PI);
                ctx.fill();
                
                // + işareti
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 12px Arial';
                ctx.textAlign = 'center';
                ctx.fillText('+', x, y + 4);
            }
        });
    }
    
    // Legend çiz
    drawLegend(ctx, width, height) {
        const legendY = height * 0.98;
        
        // Ana trend
        ctx.fillStyle = '#28a745';
        ctx.fillRect(width * 0.1, legendY - 8, 16, 3);
        ctx.fillStyle = '#495057';
        ctx.font = '12px Arial';
        ctx.textAlign = 'left';
        ctx.fillText('Yeni Kayıt (adet)', width * 0.1 + 24, legendY);
        
        // Önceki dönem (tüm periyotlar için)
        const activeButton = document.querySelector('.trend-controls .active');
        const days = activeButton ? parseInt(activeButton.dataset.period) : 7;
        
            ctx.strokeStyle = '#28a74566';
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 5]);
            ctx.beginPath();
            ctx.moveTo(width * 0.4, legendY - 8);
            ctx.lineTo(width * 0.4 + 16, legendY - 8);
            ctx.stroke();
            ctx.setLineDash([]);
            
            ctx.fillStyle = '#6c757d';
            ctx.fillText('Önceki dönem', width * 0.4 + 24, legendY);
        
        // Moving average (aktifse)
        const movingAverageToggle = document.getElementById('moving-average-toggle');
        if (movingAverageToggle && movingAverageToggle.checked) {
            ctx.strokeStyle = '#ff6b35';
            ctx.lineWidth = 2;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(width * 0.6, legendY - 8);
            ctx.lineTo(width * 0.6 + 16, legendY - 8);
            ctx.stroke();
            ctx.setLineDash([]);
            
            ctx.fillStyle = '#ff6b35';
            ctx.fillText('3 Gün Ortalama', width * 0.6 + 24, legendY);
        }
    }
    
    // Trend grafik verisi oluştur - TEK VERİ KAYNAĞI ile UTC tutarlılığı
    getTrendChartData(days) {
        console.log(`[TLX Dashboard] Calculate trend data from same source: ${this.records.length} records`);
        
        const data = [];
        const today = new Date();
        
        // UTC bazlı gün hesaplama
        const utcToday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
        
        for (let i = days - 1; i >= 0; i--) {
            const date = new Date(utcToday);
            date.setUTCDate(utcToday.getUTCDate() - i);
            
            // Gün başlangıcı UTC (00:00:00)
            const dayStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
            
            // Gün sonu UTC (23:59:59.999)
            const dayEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
            
            // TEK VERİ KAYNAĞI: this.records kullan
            const dayRecords = this.records.filter(record => {
                if (!record || !record.ts) return false;
                const recordDate = new Date(record.ts);
                return recordDate >= dayStart && recordDate <= dayEnd;
            });
            
            const count = dayRecords.length;
            
            data.push({
                date: date.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' }),
                count: count,
                records: dayRecords, // Günlük kayıtları da sakla
                fullDate: date,
                utcStart: dayStart.toISOString(),
                utcEnd: dayEnd.toISOString()
            });
        }
        
        // TUTARLILIK DOĞRULAMASI: Grafik toplamı = this.records.length
        const totalChartRecords = data.reduce((sum, day) => sum + day.count, 0);
        const totalSourceRecords = this.records.length;
        
        console.log(`[TLX Dashboard] Trend data calculated:`, {
            totalDays: days,
            totalRecords: totalChartRecords,
            sourceRecords: totalSourceRecords,
            consistency: totalChartRecords === totalSourceRecords
        });
        
        if (totalChartRecords !== totalSourceRecords) {
            console.warn(`[TLX Dashboard] Chart data inconsistency: Chart shows ${totalChartRecords}, Source has ${totalSourceRecords}`);
        }
        
        return data;
    }
    
    // Önceki dönem verisi al - UTC tutarlılığı ile
    getPreviousPeriodData(days) {
        const data = [];
        const today = new Date();
        
        // UTC bazlı gün hesaplama
        const utcToday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
        
        // Önceki dönem için gün aralığı hesapla
        const startDay = days + 1;
        const endDay = days * 2;
        
        for (let i = startDay; i <= endDay; i++) {
            const date = new Date(utcToday);
            date.setUTCDate(utcToday.getUTCDate() - i);
            
            // Gün başlangıcı UTC (00:00:00)
            const dayStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
            
            // Gün sonu UTC (23:59:59.999)
            const dayEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
            
            const count = this.records.filter(record => {
                const recordDate = new Date(record.ts);
                return recordDate >= dayStart && recordDate <= dayEnd;
            }).length;
            
            data.push({
                date: date.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' }),
                count: count,
                fullDate: date,
                utcStart: dayStart.toISOString(),
                utcEnd: dayEnd.toISOString()
            });
        }
        
        console.log(`[TLX] Previous period data generated for ${days} days with UTC consistency`);
        return data;
    }

    // Trend başlığını güncelle
    updateTrendTitle() {
        const activeButton = document.querySelector('.trend-controls .active');
        const titleElement = document.getElementById('trend-title');
        
        if (activeButton && titleElement) {
            const days = activeButton.dataset.period;
            titleElement.textContent = `Son ${days} Gün Trend`;
            console.log('[TLX Dashboard] Trend title updated:', `Son ${days} Gün Trend`);
        }
    }
    
    // Trend loading spinner göster
    showTrendLoading() {
        const canvas = document.getElementById('trend-chart');
        const loadingState = document.getElementById('chart-loading');
        const emptyState = document.getElementById('chart-empty-state');
        
        if (!canvas) return;
        
        // Canvas'ı gizle, loading'i göster
        canvas.style.display = 'none';
        if (loadingState) loadingState.style.display = 'flex';
        if (emptyState) emptyState.style.display = 'none';
    }
    
    // Trend loading spinner gizle
    hideTrendLoading() {
        const canvas = document.getElementById('trend-chart');
        const loadingState = document.getElementById('chart-loading');
        
        if (!canvas) return;
        
        // Canvas'ı göster, loading'i gizle
        canvas.style.display = 'block';
        if (loadingState) loadingState.style.display = 'none';
    }

    // Trend kontrolleri için event listener
    setupTrendControls() {
        const trendControls = document.querySelectorAll('.trend-controls button');
        trendControls.forEach(button => {
            button.addEventListener('click', (e) => {
                const days = e.target.dataset.period;
                this.switchTrendPeriod(parseInt(days));
            });
        });
        
        // Local storage'dan kaydedilen periyodu yükle
        const savedPeriod = this.getSavedTrendPeriod();
        this.switchTrendPeriod(parseInt(savedPeriod));
        
        // Moving average toggle kaldırıldı (yeni tasarım kuralı)
        
        // Canvas tooltip ekle
        this.setupCanvasTooltip();
        
        console.log('[TLX Dashboard] Trend controls setup completed');
    }
    
    // Local storage'dan trend periyodu al
    getSavedTrendPeriod() {
        return localStorage.getItem('tlx-trend-period') || '7';
    }
    
    // Local storage'a trend periyodu kaydet
    saveTrendPeriod(period) {
        localStorage.setItem('tlx-trend-period', period.toString());
    }
    
    // Moving average toggle
    setupMovingAverageToggle() {
        const toggleContainer = document.createElement('div');
        toggleContainer.className = 'moving-average-toggle';
        toggleContainer.style.cssText = `
            position: absolute;
            top: 16px;
            right: 16px;
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 12px;
            color: #6c757d;
            z-index: 10;
            background: rgba(255, 255, 255, 0.95);
            padding: 8px 12px;
            border-radius: 8px;
            border: 1px solid #e5e7eb;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
            backdrop-filter: blur(4px);
        `;
        
        toggleContainer.innerHTML = `
            <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; user-select: none;">
                <input type="checkbox" id="moving-average-toggle" style="width: 16px; height: 16px; accent-color: #28a745;">
                <span style="font-weight: 500;">3 Gün Ortalama</span>
            </label>
        `;
        
        // Trend chart container'a ekle
        const trendContainer = document.querySelector('.trend-chart-container');
        if (trendContainer) {
            trendContainer.style.position = 'relative';
            trendContainer.appendChild(toggleContainer);
            
            // Local storage'dan değeri al
            const savedValue = localStorage.getItem('tlx-moving-average') === 'true';
            const toggle = toggleContainer.querySelector('#moving-average-toggle');
            toggle.checked = savedValue;
            
            // Event listener
            toggle.addEventListener('change', (e) => {
                localStorage.setItem('tlx-moving-average', e.target.checked);
                this.updateTrendChart();
            });
        }
    }
    
    // Moving average hesapla
    calculateMovingAverage(data, windowSize = 3) {
        if (data.length < windowSize) return data;
        
        const result = [];
        
        for (let i = 0; i < data.length; i++) {
            if (i < windowSize - 1) {
                result.push(data[i]);
            } else {
                const sum = data.slice(i - windowSize + 1, i + 1).reduce((acc, val) => acc + val.count, 0);
                result.push({
                    ...data[i],
                    count: Math.round(sum / windowSize)
                });
            }
        }
        
        return result;
    }
    
    // Canvas tooltip kurulumu
    setupCanvasTooltip() {
        const canvas = document.getElementById('trend-chart');
        if (!canvas) return;
        
        const tooltip = document.createElement('div');
        tooltip.id = 'chart-tooltip';
        tooltip.style.cssText = `
            position: absolute;
            background: #1F2937;
            color: #FFFFFF;
            padding: 8px 12px;
            border-radius: 6px;
            font-size: 12px;
            pointer-events: none;
            z-index: 1000;
            display: none;
            white-space: nowrap;
            box-shadow: 0 2px 6px rgba(0,0,0,0.15);
            border: 1px solid rgba(255, 255, 255, 0.1);
        `;
        
        canvas.parentNode.appendChild(tooltip);
        
        // Mouse move event - gecikme yok
        canvas.addEventListener('mousemove', (e) => {
            this.handleCanvasMouseMoveOptimized(e, tooltip);
        });
        
        // Mouse leave event
        canvas.addEventListener('mouseleave', () => {
            tooltip.style.display = 'none';
        });
    }
    
    // Canvas mouse move handler
    handleCanvasMouseMove(e, tooltip) {
        const canvas = e.target;
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        
        // Aktif periyodu al
        const activeButton = document.querySelector('.trend-controls .active');
        const days = activeButton ? parseInt(activeButton.dataset.period) : 7;
        
        // Grafik verilerini al
        const chartData = this.getTrendChartData(days);
        if (chartData.length === 0) return;
        
        // X koordinatını veri indeksine çevir
        const canvasWidth = canvas.width;
        const xStep = canvasWidth * 0.8 / (chartData.length - 1);
        const startX = canvasWidth * 0.1;
        
        let dataIndex = -1;
        for (let i = 0; i < chartData.length; i++) {
            const dataX = startX + (i * xStep);
            if (Math.abs(x - dataX) < xStep / 2) {
                dataIndex = i;
                break;
            }
        }
        
        if (dataIndex >= 0 && dataIndex < chartData.length) {
            const data = chartData[dataIndex];
            const date = new Date();
            date.setDate(date.getDate() - (days - 1 - dataIndex));
            
            tooltip.innerHTML = `
                <strong>${date.toLocaleDateString('tr-TR', { day: '2-digit', month: 'long' })}</strong><br>
                ${data.count} yeni kayıt
            `;
            
            tooltip.style.display = 'block';
            tooltip.style.left = (e.clientX + 10) + 'px';
            tooltip.style.top = (e.clientY - 30) + 'px';
        } else {
            tooltip.style.display = 'none';
        }
    }

    // Buton event listener'ları
    setupButtonListeners() {
        console.log('[TLX Dashboard] Setting up button listeners...');
        
        const filterToggle = document.getElementById('filter-toggle');
        console.log('[TLX Dashboard] Filter toggle button found:', !!filterToggle);
        if (filterToggle) {
            filterToggle.addEventListener('click', () => {
                console.log('[TLX Dashboard] Filter toggle clicked!');
                this.toggleFilterPanel();
            });
        }

        const deleteSelected = document.getElementById('delete-selected');
        console.log('[TLX Dashboard] Delete selected button found:', !!deleteSelected);
        if (deleteSelected) {
            deleteSelected.addEventListener('click', () => {
                console.log('[TLX Dashboard] Delete selected clicked!');
                this.deleteSelectedRecords();
            });
        }

        const importBtn = document.getElementById('import-btn');
        console.log('[TLX Dashboard] Import button found:', !!importBtn);
        if (importBtn) {
            importBtn.addEventListener('click', () => {
                console.log('[TLX Dashboard] Import clicked!');
                this.importRecords();
            });
        }

        const exportBtn = document.getElementById('export-btn');
        console.log('[TLX Dashboard] Export button found:', !!exportBtn);
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                console.log('[TLX Dashboard] Export clicked!');
                this.showExportMenu();
            });
        }


        
        // Refresh butonu
        const refreshBtn = document.getElementById('refresh-btn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => {
                this.refreshDashboard();
            });
        }
        
        // Bug Report butonu
        const bugReportBtn = document.getElementById('bug-report-btn');
        if (bugReportBtn) {
            bugReportBtn.addEventListener('click', () => {
                this.showBugReportModal();
            });
        }
        
        // Yardım butonu
        const helpBtn = document.getElementById('help-btn');
        if (helpBtn) {
            helpBtn.addEventListener('click', () => {
                this.showHelpModal();
            });
        }
        
        // Tüm info-icon (?) butonlarına event listener ekle
        const infoIcons = document.querySelectorAll('.info-icon');
        infoIcons.forEach(icon => {
            icon.addEventListener('click', () => {
                this.showHelpModal();
            });
            
            // Cursor pointer ekle
            icon.style.cursor = 'pointer';
        });

        console.log('[TLX Dashboard] Button listeners setup completed');
    }

    // Table ve toast event listener'ları kur
    setupTableListeners() {
        document.addEventListener('click', (e) => {
            if (e.target.classList.contains('copy-record-btn')) {
                const selector = e.target.dataset.selector;
                this.copyRecord(selector);
            }
            
            if (e.target.classList.contains('detail-btn')) {
                const index = e.target.dataset.index;
                this.showDetails(parseInt(index));
            }
            
            if (e.target.classList.contains('toast-close')) {
                const toast = e.target.closest('.tlx-toast');
                if (toast) {
                    toast.remove();
                }
            }
            
            // En üst checkbox (select all) kontrolü
            if (e.target.id === 'select-all-checkbox') {
                this.toggleSelectAll(e.target.checked);
            }
            
            // Tekil kayıt checkbox kontrolü
            if (e.target.classList.contains('record-checkbox')) {
                this.updateSelectAllCheckbox();
            }
        });
        
        console.log('[TLX Dashboard] Table listeners setup completed');
    }

    // Kayıt kopyalama fonksiyonu - READ_ONLY aksiyon
    copyRecord(selector) {
        console.log('[TLX Dashboard] Copy record clicked:', selector);
        
        // Aksiyon sistemi ile yürüt
        return this.executeAction('copy', { selector });
    }
    
    // Export işle - READ_ONLY aksiyon
    handleExport(type) {
        console.log('[TLX Dashboard] Export type:', type);
        
        // Aksiyon sistemi ile yürüt
        return this.executeAction('export', { type });
    }
    
    // Kayıtları import et - MUTATION aksiyon
    importRecords() {
        console.log('[TLX Dashboard] Import clicked');
        
        // Aksiyon sistemi ile yürüt
        return this.executeAction('import');
    }
    
    // Import işlemini doğrudan yürüt (aksiyon sistemi için)
    async importRecordsDirect() {
        console.log('[TLX Dashboard] Direct import execution');
        
        try {
            // Dosya seçimi için input oluştur
            const fileInput = document.createElement('input');
            fileInput.type = 'file';
            fileInput.accept = '.json';
            fileInput.style.display = 'none';
            
            fileInput.onchange = async (event) => {
                const file = event.target.files[0];
                if (!file) return;
                
                try {
                    const text = await file.text();
                    const importData = JSON.parse(text);
                    
                    if (Array.isArray(importData)) {
                        // Yeni kayıtları ekle
                        const newRecords = importData.map(record => ({
                            ...record,
                            id: `import-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                            ts: record.ts || new Date().toISOString()
                        }));
                        
                        this.records.push(...newRecords);
                        
                        // Local storage'a kaydet
                        this.saveRecords();
                        
                        this.showToast(`${newRecords.length} kayıt başarıyla import edildi`, 'success');
                                                console.log('[TLX Dashboard] Import completed:', newRecords.length, 'records');
                        
                    } else {
                        // Hata popup'ı kaldırıldı - sadece console'da log
                        console.error('[TLX] Invalid import format');
                    }
                } catch (error) {
                    console.error('[TLX Dashboard] Import error:', error);
                    // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Import error:', error.message);
                }
                
                // Input'u temizle
                document.body.removeChild(fileInput);
            };
            
            document.body.appendChild(fileInput);
            fileInput.click();
            
        } catch (error) {
            console.error('[TLX Dashboard] Import setup failed:', error);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Import setup error');
        }
    }
    
    // Seçili kayıtları sil - MUTATION aksiyon
    deleteSelectedRecords() {
        console.log('[TLX Dashboard] Sil butonu tıklandı');
        
        // Aksiyon sistemi ile yürüt
        return this.executeAction('delete');
    }
    
    // Silme işlemini doğrudan yürüt (aksiyon sistemi için)
    async deleteSelectedRecordsDirect() {
        console.log('[TLX Dashboard] Direct delete execution');
        
        try {
            const selectedRows = document.querySelectorAll('#data-table tbody tr.selected');
            
            if (selectedRows.length === 0) {
                // Uyarı popup'ı kaldırıldı - sadece console'da log
            console.warn('[TLX] No records selected for deletion');
                return;
            }
            
            // Onay al
            const confirmDelete = confirm(`${selectedRows.length} kayıt silinecek. Emin misiniz?`);
            if (!confirmDelete) return;
            
            const deletedCount = selectedRows.length;
            
            // Seçili kayıtları kaldır
            selectedRows.forEach(row => {
                const index = parseInt(row.dataset.index);
                if (index >= 0 && index < this.records.length) {
                    this.records.splice(index, 1);
                }
                row.remove();
            });
            
            // Local storage'a kaydet
            this.saveRecords();
            
            // Tabloyu güncelle
            this.updateTableAtomic();
            
            this.showToast(`${deletedCount} kayıt başarıyla silindi`, 'success');
            console.log('[TLX Dashboard] Delete completed:', deletedCount, 'records');
            
        } catch (error) {
            console.error('[TLX Dashboard] Delete error:', error);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Delete error:', error.message);
        }
    }

    // Fallback copy fonksiyonu
    fallbackCopy(text) {
        try {
            const tempInput = document.createElement('input');
            tempInput.style.position = 'absolute';
            tempInput.style.left = '-9999px';
            tempInput.value = text;
            document.body.appendChild(tempInput);
            tempInput.select();
            const success = document.execCommand('copy');
            document.body.removeChild(tempInput);
            
            if (success) {
                // CRITICAL: Toast yerine yeşil popup göster
                this.showCopyConfirmation(text);
                console.log('[TLX] Selector copied via fallback method');
            } else {
                // Hata popup'ı kaldırıldı - sadece console'da log
                console.error('[TLX] Copy failed');
            }
        } catch (err) {
            console.error('[TLX Dashboard] Fallback copy failed:', err);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Fallback copy failed');
        }
    }

    // Detay gösterme fonksiyonu
    showDetails(index) {
        console.log('[TLX Dashboard] Show details clicked for index:', index);
        
        if (index >= 0 && index < this.records.length) {
            const record = this.records[index];
            
            // Detay modal'ı göster
            this.showDetailModal(record);
            this.showActionPopup('Detay açıldı', 'info');
        } else {
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Record not found');
        }
    }
    
    // Detay modal'ını göster - Event Listener'lı versiyon
    showDetailModal(record) {
        const detailModal = document.createElement('div');
        detailModal.className = 'modal detail-modal';
        detailModal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3>Kayıt Detayları</h3>
                    <button class="modal-close" id="modal-close-btn">×</button>
                </div>
                <div class="modal-body">
                    <div class="detail-grid">
                        <div class="detail-item">
                            <label>Selector:</label>
                            <code>${record.selector}</code>
                        </div>
                        <div class="detail-item">
                            <label>Host:</label>
                            <span>${record.host || 'N/A'}</span>
                        </div>
                        <div class="detail-item">
                            <label>Strategy:</label>
                            <span>${record.strategy || 'N/A'}</span>
                        </div>
                        <div class="detail-item">
                            <label>Score:</label>
                            <span>${record.score || 'N/A'}</span>
                        </div>
                        <div class="detail-item">
                            <label>Confidence:</label>
                            <span class="conf-badge conf-${this.getConfidenceClass(record.confidence)}">${this.getConfidenceLabel(record.confidence)}</span>
                        </div>
                        <div class="detail-item">
                            <label>Risk:</label>
                            <span class="risk-badge risk-${this.getRiskClass(record.risk)}">${this.getRiskLabel(record.risk)}</span>
                        </div>
                        <div class="detail-item">
                            <label>Timestamp:</label>
                            <span>${new Date(record.ts).toLocaleString('tr-TR')}</span>
                        </div>
                        <div class="detail-item">
                            <label>Text:</label>
                            <span>${record.text || 'N/A'}</span>
                        </div>
                    </div>
                </div>
                <div class="modal-footer">
                    <button class="btn btn-primary" id="copy-selector-btn">Selector'ı Kopyala</button>
                    <button class="btn btn-secondary" id="close-modal-btn">Kapat</button>
                </div>
            </div>
        `;
        
        document.body.appendChild(detailModal);
        
        // Event Listener'ları ekle
        this.setupDetailModalListeners(detailModal, record);
        
        // Modal'ı göster
        setTimeout(() => detailModal.classList.add('show'), 10);
        
        console.log('[TLX Dashboard] Detail modal opened with event listeners');
    }
    
    // Detay modal event listener'larını kur
    setupDetailModalListeners(modal, record) {
        // Kapat butonu (X)
        const closeBtn = modal.querySelector('#modal-close-btn');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                this.closeDetailModal(modal);
            });
        }
        
        // Selector'ı Kopyala butonu
        const copyBtn = modal.querySelector('#copy-selector-btn');
        if (copyBtn) {
            copyBtn.addEventListener('click', () => {
                this.copySelectorFromModal(record.selector);
            });
        }
        
        // Kapat butonu (footer)
        const closeFooterBtn = modal.querySelector('#close-modal-btn');
        if (closeFooterBtn) {
            closeFooterBtn.addEventListener('click', () => {
                this.closeDetailModal(modal);
            });
        }
        
        // Modal dışına tıklayınca kapat
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                this.closeDetailModal(modal);
            }
        });
        
        // ESC tuşu ile kapat
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal.classList.contains('show')) {
                this.closeDetailModal(modal);
            }
        });
        
        console.log('[TLX Dashboard] Detail modal event listeners setup completed');
        
        // Modal CSS'ini ekle
        this.addDetailModalCSS();
    }
    
    // Detay modal CSS'ini ekle
    addDetailModalCSS() {
        if (document.getElementById('detail-modal-css')) return; // Zaten eklenmiş
        
        const style = document.createElement('style');
        style.id = 'detail-modal-css';
        style.textContent = `
            .detail-modal {
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0, 0, 0, 0.5);
                display: flex;
                align-items: center;
                justify-content: center;
                z-index: 1000;
                opacity: 0;
                visibility: hidden;
                transition: all 0.3s ease;
            }
            
            .detail-modal.show {
                opacity: 1;
                visibility: visible;
            }
            
            .detail-modal .modal-content {
                background: white;
                border-radius: 12px;
                box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.1);
                max-width: 500px;
                width: 90%;
                max-height: 80vh;
                overflow-y: auto;
                transform: scale(0.9);
                transition: transform 0.3s ease;
            }
            
            .detail-modal.show .modal-content {
                transform: scale(1);
            }
            
            .detail-modal .modal-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 20px 24px 16px;
                border-bottom: 1px solid #e5e7eb;
            }
            
            .detail-modal .modal-header h3 {
                margin: 0;
                font-size: 18px;
                font-weight: 600;
                color: #111827;
            }
            
            .detail-modal .modal-close {
                background: none;
                border: none;
                font-size: 24px;
                cursor: pointer;
                color: #6b7280;
                padding: 4px;
                border-radius: 4px;
                transition: all 0.2s ease;
            }
            
            .detail-modal .modal-close:hover {
                background: #f3f4f6;
                color: #374151;
            }
            
            .detail-modal .modal-body {
                padding: 20px 24px;
            }
            
            .detail-modal .detail-grid {
                display: grid;
                gap: 16px;
            }
            
            .detail-modal .detail-item {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 12px 0;
                border-bottom: 1px solid #f3f4f6;
            }
            
            .detail-modal .detail-item:last-child {
                border-bottom: none;
            }
            
            .detail-modal .detail-item label {
                font-weight: 500;
                color: #374151;
                min-width: 100px;
            }
            
            .detail-modal .detail-item code {
                background: #f3f4f6;
                padding: 4px 8px;
                border-radius: 4px;
                font-family: 'Monaco', 'Menlo', monospace;
                font-size: 13px;
                color: #1f2937;
                max-width: 250px;
                word-break: break-all;
            }
            
            .detail-modal .detail-item span {
                color: #6b7280;
                font-weight: 500;
            }
            
            .detail-modal .modal-footer {
                display: flex;
                gap: 12px;
                padding: 20px 24px;
                border-top: 1px solid #e5e7eb;
                justify-content: flex-end;
            }
            
            .detail-modal .btn {
                padding: 10px 20px;
                border: none;
                border-radius: 6px;
                font-weight: 500;
                cursor: pointer;
                transition: all 0.2s ease;
                font-size: 14px;
            }
            
            .detail-modal .btn-primary {
                background: #3b82f6;
                color: white;
            }
            
            .detail-modal .btn-primary:hover {
                background: #2563eb;
            }
            
            .detail-modal .btn-secondary {
                background: #6b7280;
                color: white;
            }
            
            .detail-modal .btn-secondary:hover {
                background: #4b5563;
            }
            
            .detail-modal .conf-badge,
            .detail-modal .risk-badge {
                padding: 4px 12px;
                border-radius: 20px;
                font-size: 12px;
                font-weight: 600;
                text-transform: uppercase;
            }
            
            .detail-modal .conf-strong {
                background: #dbeafe;
                color: #1e40af;
            }
            
            .detail-modal .conf-mid {
                background: #fef3c7;
                color: #92400e;
            }
            
            .detail-modal .conf-weak {
                background: #fee2e2;
                color: #dc2626;
            }
            
            .detail-modal .risk-low {
                background: #dcfce7;
                color: #166534;
            }
            
            .detail-modal .risk-med {
                background: #fef3c7;
                color: #92400e;
            }
            
            .detail-modal .risk-high {
                background: #fee2e2;
                color: #dc2626;
            }
        `;
        
        document.head.appendChild(style);
        console.log('[TLX Dashboard] Detail modal CSS added');
    }
    
    // Selector'ı modal'dan kopyala
    copySelectorFromModal(selector) {
        try {
            navigator.clipboard.writeText(selector).then(() => {
                console.log('[TLX Dashboard] Selector copied from modal:', selector);
                // Toast mesajı kaldırıldı - sadece console'da log
            }).catch(err => {
                console.error('[TLX Dashboard] Clipboard write failed:', err);
                // Fallback kopyalama
                this.fallbackCopy(selector);
            });
        } catch (error) {
            console.error('[TLX Dashboard] Copy operation failed:', error);
            // Fallback kopyalama
            this.fallbackCopy(selector);
        }
    }
    
    // Modal'ı kapat
    closeDetailModal(modal) {
        if (modal) {
            modal.classList.remove('show');
            setTimeout(() => {
                if (modal.parentNode) {
                    modal.parentNode.removeChild(modal);
                }
            }, 300); // CSS transition için bekle
            
            console.log('[TLX Dashboard] Detail modal closed');
        }
    }

            // Filtre paneli toggle
        toggleFilterPanel() {
            console.log('[TLX Dashboard] Filtreler butonu tıklandı');
            
            const filterPanel = document.getElementById('filter-panel');
            if (filterPanel) {
                const isVisible = filterPanel.style.display !== 'none';
                filterPanel.style.display = isVisible ? 'none' : 'block';
                
                const filterToggle = document.getElementById('filter-toggle');
                if (filterToggle) {
                    filterToggle.querySelector('span').textContent = isVisible ? 'Filtreler' : 'Gizle';
                }
                
                // Filtre paneli açıldığında bildirim göster
                if (!isVisible) {
                    // Popup mesajı kaldırıldı - sadece console'da log
                console.log('[TLX] Filter panel opened');
                }
            } else {
                // Filtre paneli yoksa oluştur
                this.createFilterPanel();
            }
        }
    
    // Filtre paneli oluştur
    createFilterPanel() {
        const filterPanel = document.createElement('div');
        filterPanel.id = 'filter-panel';
        filterPanel.className = 'filter-panel';
        filterPanel.style.cssText = `
            background: white;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            padding: 20px;
            margin: 20px 0;
            box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
        `;
        
        filterPanel.innerHTML = `
            <h3 style="margin-bottom: 16px; color: #374151;">Filtreler</h3>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px;">
                <div>
                    <label style="display: block; margin-bottom: 8px; font-weight: 500; color: #374151;">Host</label>
                    <select id="filter-host" style="width: 100%; padding: 8px; border: 1px solid #d1d5db; border-radius: 4px;">
                        <option value="">Tümü</option>
                        <option value="test.com">test.com</option>
                        <option value="example.com">example.com</option>
                        <option value="demo.com">demo.com</option>
                    </select>
                </div>
                <div>
                    <label style="display: block; margin-bottom: 8px; font-weight: 500; color: #374151;">Risk</label>
                    <select id="filter-risk" style="width: 100%; padding: 8px; border: 1px solid #d1d5db; border-radius: 4px;">
                        <option value="">Tümü</option>
                        <option value="low">Düşük</option>
                        <option value="med">Orta</option>
                        <option value="high">Yüksek</option>
                    </select>
                </div>
                <div>
                    <label style="display: block; margin-bottom: 8px; font-weight: 500; color: #374151;">Confidence</label>
                    <select id="filter-confidence" style="width: 100%; padding: 8px; border: 1px solid #d1d5db; border-radius: 4px;">
                        <option value="">Tümü</option>
                        <option value="strong">Güçlü</option>
                        <option value="mid">Orta</option>
                        <option value="weak">Zayıf</option>
                    </select>
                </div>
            </div>
            <div style="margin-top: 20px; display: flex; gap: 12px;">
                <button id="apply-filters" class="btn btn-primary" style="padding: 8px 16px;">Filtreleri Uygula</button>
                <button id="clear-filters" class="btn btn-secondary" style="padding: 8px 16px;">Filtreleri Temizle</button>
            </div>
        `;
        
        // Filtre panelini tablo üstüne ekle
        const tableContainer = document.querySelector('.records-container');
        if (tableContainer) {
            tableContainer.parentNode.insertBefore(filterPanel, tableContainer);
        }
        
        // Filtre butonlarına event listener ekle
        this.setupFilterListeners();
        
                    // Popup mesajı kaldırıldı - sadece console'da log
            console.log('[TLX] Filter panel created');
    }
    
    // Filtre listener'larını kur
    setupFilterListeners() {
        const applyFiltersBtn = document.getElementById('apply-filters');
        const clearFiltersBtn = document.getElementById('clear-filters');
        
        if (applyFiltersBtn) {
            applyFiltersBtn.addEventListener('click', () => {
                this.applyFilters();
            });
        }
        
        if (clearFiltersBtn) {
            clearFiltersBtn.addEventListener('click', () => {
                this.clearFilters();
            });
        }
    }
    
    // Filtreleri uygula
    applyFilters() {
        const hostFilter = document.getElementById('filter-host')?.value;
        const riskFilter = document.getElementById('filter-risk')?.value;
        const confidenceFilter = document.getElementById('filter-confidence')?.value;
        
        this.filteredRecords = this.records.filter(record => {
            let matches = true;
            
            if (hostFilter && record.host !== hostFilter) matches = false;
            if (riskFilter && record.risk !== riskFilter) matches = false;
            if (confidenceFilter && record.confidence !== confidenceFilter) matches = false;
            
            return matches;
        });
        
        this.currentPage = 1;
        this.updateTable();
        
                    // Popup mesajı kaldırıldı - sadece console'da log
            console.log(`[TLX] ${this.filteredRecords.length} records filtered`);
    }
    
    // Filtreleri temizle
    clearFilters() {
        this.filteredRecords = this.records;
        this.currentPage = 1;
        this.updateTable();
        
        // Select değerlerini sıfırla
        const filterSelects = document.querySelectorAll('#filter-panel select');
        filterSelects.forEach(select => select.value = '');
        
                    // Popup mesajı kaldırıldı - sadece console'da log
            console.log('[TLX] Filters cleared');
    }

            // Seçili kayıtları sil
        deleteSelectedRecords() {
            console.log('[TLX Dashboard] Sil butonu tıklandı');
            
            // Aksiyon sistemi ile yürüt
            return this.executeAction('delete');
        }
    
    // Seçili kayıtları gerçekten sil
    performDeleteSelected(selectedCheckboxes) {
        const selectedIndices = Array.from(selectedCheckboxes).map(cb => parseInt(cb.dataset.index)).sort((a, b) => b - a);
        
        // Seçili kayıtları records dizisinden kaldır
        selectedIndices.forEach(index => {
            if (index >= 0 && index < this.records.length) {
                this.records.splice(index, 1);
            }
        });
        
        // Dashboard'ı güncelle
        this.updateDashboard();
        
        // Select all checkbox'ı sıfırla
        const selectAllCheckbox = document.getElementById('select-all-checkbox');
        if (selectAllCheckbox) {
            selectAllCheckbox.checked = false;
            selectAllCheckbox.indeterminate = false;
        }
        
        this.showToast(`${selectedIndices.length} kayıt başarıyla silindi`, 'success');
        this.showActionPopup(`${selectedIndices.length} kayıt silindi`, 'success');
        
        console.log('[TLX Dashboard] Records deleted:', selectedIndices.length);
    }
    
    // Aksiyon sonrası popup göster
    showActionPopup(message, type = 'success') {
        const popup = document.createElement('div');
        popup.className = 'action-popup';
        popup.innerHTML = `
            <div class="popup-content ${type}">
                <span class="popup-icon">${type === 'success' ? '✓' : type === 'error' ? '✗' : 'ℹ'}</span>
                <span class="popup-message">${message}</span>
            </div>
        `;
        
        document.body.appendChild(popup);
        
        // Popup'ı göster
        setTimeout(() => popup.classList.add('show'), 10);
        
        // 2 saniye sonra kaldır
        setTimeout(() => {
            popup.classList.remove('show');
            setTimeout(() => popup.remove(), 300);
        }, 2000);
    }

    // Toast göster - MV3 Toast Sistemi (Hata mesajları kaldırıldı)
    showToast(message, level = 'info', title = '') {
        // CRITICAL: Refresh modunda toast gösterme
        if (this.isRefreshMode) {
            console.log('[TLX] Toast blocked during refresh mode:', { message, level, title });
            return;
        }
        
        // Hata ve uyarı mesajları gösterilmiyor - sadece console'da log
        if (level === 'error' || level === 'warning') {
            console.log(`[TLX] ${level.toUpperCase()}: ${message}`);
            return; // Hata/uyarı popup'ları gösterilmiyor
        }
        
        // Sadece success ve info mesajları göster
        console.log(`[TLX] ${level.toUpperCase()}: ${message}`);
        
        const existingToasts = document.querySelectorAll('.tlx-toast');
        if (existingToasts.length >= 3) {
            existingToasts[0].remove();
        }
        
        const toast = document.createElement('div');
        toast.className = 'tlx-toast';
        toast.setAttribute('role', 'alert');
        toast.setAttribute('aria-live', 'polite');
        
        const toastContent = title ? 
            `<div class="toast-title">${title}</div><div class="toast-message">${message}</div>` :
            `<div class="toast-message">${message}</div>`;
        
        toast.innerHTML = `
            <div class="toast-content">
                ${toastContent}
                <button class="toast-close">×</button>
            </div>
        `;
        
        const levelColors = {
            success: { bg: 'var(--success-600)', icon: '✓' },
            info: { bg: 'var(--info-600)', icon: 'ℹ' }
        };
        
        const colors = levelColors[level] || levelColors.info;
        
        toast.style.cssText = `
            position: fixed;
            bottom: 20px;
            right: 20px;
            background: ${colors.bg};
            color: white;
            padding: 16px 20px;
            border-radius: var(--radius-card);
            z-index: 9999;
            font-size: 14px;
            box-shadow: var(--shadow-card);
            max-width: 400px;
            min-width: 300px;
            animation: slideInUp 0.3s ease;
        `;
        
        const durations = {
            success: 5000,  // 5 saniye
            info: 5000      // 5 saniye
        };
        
        document.body.appendChild(toast);
        
        // Toast CSS'ini ekle
        this.addToastCSS();
        
        // Toast close butonu event listener ekle
        const closeBtn = toast.querySelector('.toast-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                toast.remove();
            });
        }
        
        setTimeout(() => {
            if (toast.parentElement) {
                toast.remove();
            }
        }, durations[level] || 5000);
        
        const escHandler = (e) => {
            if (e.key === 'Escape' && toast.parentElement) {
                toast.remove();
                document.removeEventListener('keydown', escHandler);
            }
        };
        document.addEventListener('keydown', escHandler);
    }
    
    // Toast CSS'ini ekle - Siyah, Belirgin Yazı
    addToastCSS() {
        if (document.getElementById('toast-css')) return; // Zaten eklenmiş
        
        const style = document.createElement('style');
        style.id = 'toast-css';
        style.textContent = `
            .tlx-toast {
                position: fixed;
                bottom: 20px;
                right: 20px;
                background: #ffffff;
                color: #000000;
                padding: 18px 24px;
                border-radius: 10px;
                z-index: 9999;
                font-size: 16px;
                box-shadow: 0 15px 35px -10px rgba(0, 0, 0, 0.4);
                max-width: 450px;
                min-width: 350px;
                animation: slideInUp 0.3s ease;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                border: 3px solid #e5e7eb;
                font-weight: 600;
            }
            
            .tlx-toast .toast-content {
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                gap: 12px;
            }
            
            .tlx-toast .toast-title {
                font-weight: 700;
                margin-bottom: 4px;
                font-size: 15px;
                color: #111827;
            }
            
            .tlx-toast .toast-message {
                flex: 1;
                line-height: 1.4;
                color: #374151;
                font-weight: 500;
            }
            
            .tlx-toast .toast-close {
                background: #f3f4f6;
                border: 1px solid #d1d5db;
                color: #6b7280;
                font-size: 18px;
                cursor: pointer;
                padding: 0;
                width: 20px;
                height: 20px;
                display: flex;
                align-items: center;
                justify-content: center;
                border-radius: 4px;
                transition: all 0.2s ease;
                flex-shrink: 0;
            }
            
            .tlx-toast .toast-close:hover {
                background: #e5e7eb;
                color: #374151;
                border-color: #9ca3af;
            }
            
            @keyframes slideInUp {
                from {
                    transform: translateY(100%);
                    opacity: 0;
                }
                to {
                    transform: translateY(0);
                    opacity: 1;
                }
            }
            
            @keyframes slideOutDown {
                from {
                    transform: translateY(0);
                    opacity: 1;
                }
                to {
                    transform: translateY(100%);
                    opacity: 0;
                }
            }
            
            .tlx-toast.success {
                background: #ffffff;
                border-color: #10b981;
                border-width: 2px;
            }
            
            .tlx-toast.success .toast-message {
                color: #065f46;
            }
            
            .tlx-toast.info {
                background: #ffffff;
                border-color: #3b82f6;
                border-width: 2px;
            }
            
            .tlx-toast.info .toast-message {
                color: #1e40af;
            }
            
            .tlx-toast.error {
                background: #ffffff;
                border-color: #ef4444;
                border-width: 2px;
            }
            
            .tlx-toast.error .toast-message {
                color: #991b1b;
            }
            
            .tlx-toast.warning {
                background: #ffffff;
                border-color: #f59e0b;
                border-width: 2px;
            }
            
            .tlx-toast.warning .toast-message {
                color: #92400e;
            }
        `;
        
        document.head.appendChild(style);
        console.log('[TLX Dashboard] Toast CSS updated with black, bold text');
    }

    // Dashboard update legacy
    handleDashboardUpdate(message) {
        console.log('[TLX Dashboard] Legacy dashboard update:', message);
        this.updateDashboard();
    }
    
    // Tüm kayıtları seç/kaldır
    toggleSelectAll(checked) {
        const recordCheckboxes = document.querySelectorAll('.record-checkbox');
        recordCheckboxes.forEach(checkbox => {
            checkbox.checked = checked;
        });
        
        console.log('[TLX Dashboard] Select all toggled:', checked);
    }
    
    // Select all checkbox'ı güncelle
    updateSelectAllCheckbox() {
        const selectAllCheckbox = document.getElementById('select-all-checkbox');
        const recordCheckboxes = document.querySelectorAll('.record-checkbox');
        const checkedCount = document.querySelectorAll('.record-checkbox:checked').length;
        
        if (selectAllCheckbox) {
            if (checkedCount === 0) {
                selectAllCheckbox.checked = false;
                selectAllCheckbox.indeterminate = false;
            } else if (checkedCount === recordCheckboxes.length) {
                selectAllCheckbox.checked = true;
                selectAllCheckbox.indeterminate = false;
            } else {
                selectAllCheckbox.checked = false;
                selectAllCheckbox.indeterminate = true;
            }
        }
    }

    // Test verisi ekle (geliştirme aşamasında) - TEK VERİ KAYNAĞI ile
    addTestData() {
        console.log('[TLX Dashboard] Adding test data with single source system...');
        
        // CRITICAL: Eski test verilerini temizle ve yeni verileri yükle
        if (this.records.length > 0) {
            console.log('[TLX Dashboard] Clearing old test data and loading new realistic data...');
            this.records = []; // Eski verileri temizle
            
            // Eski test verilerini tamamen temizle
            this.filteredRecords = [];
            this.currentPage = 1;
            console.log('[TLX Dashboard] All old data cleared completely');
        }
        
        // Loglama başlat
        this.logDataConsistency('test_data_addition_start', { 
            previousCount: this.records.length,
            source: 'development_test'
        });
        
        try {
            // Test verisi oluştur - TEK KAYNAK
            const testRecords = this.getTestRecords();
            
            // TEK VERİ KAYNAĞI: this.records'i güncelle
            this.records = testRecords;
            
            // Snapshot ID'yi güncelle
            this.currentSnapshotId = `test-${Date.now()}`;
            
            console.log(`[TLX Dashboard] Test data loaded: ${testRecords.length} records from single source`);
            
            // Atomik güncelleme yap - TEK KAYNAKTAN
            this.updateDashboardAtomic();
            
            // Başarılı test verisi ekleme log'u
            this.logDataConsistency('test_data_addition_success', { 
                addedCount: testRecords.length,
                totalCount: this.records.length,
                snapshotId: this.currentSnapshotId,
                source: 'single_source'
            });
            
            console.log('[TLX Dashboard] Test data added and dashboard updated atomically with', testRecords.length, 'records from single source');
            
        } catch (error) {
            console.error('[TLX Dashboard] Test data addition failed:', error);
            
            // Hata log'u
            this.logDataConsistency('test_data_addition_error', { 
                error: error.message,
                stack: error.stack
            });
        }
    }

    // Panel etkileşimlerini kur (drag, resize, akordeon)
    setupPanelInteractions(panel, panelRoot) {
        // 1. Başlıktan sürükle (drag)
        let drag = false, sx = 0, sy = 0, ox = 0, oy = 0;
        const header = panel.querySelector('.tlx-panel__header');
        
        header.addEventListener('pointerdown', e => {
            if (e.target.closest('.tlx-panel__controls')) return; // Kontrol butonlarından sürüklemeyi engelle
            drag = true;
            sx = e.clientX;
            sy = e.clientY;
            const r = panel.getBoundingClientRect();
            ox = r.left;
            oy = r.top;
            panel.setPointerCapture(e.pointerId);
            header.style.cursor = 'grabbing';
        });
        
        header.addEventListener('pointermove', e => {
            if (!drag) return;
            const { x, y } = this.clampToViewport(
                ox + (e.clientX - sx),
                oy + (e.clientY - sy),
                panel.offsetWidth,
                panel.offsetHeight
            );
            panel.style.left = x + 'px';
            panel.style.top = y + 'px';
            panel.style.transform = 'none';
        });
        
        header.addEventListener('pointerup', () => {
            drag = false;
            header.style.cursor = 'grab';
        });
        
        // 2. Köşeden resize
        let rez = false, sw = 0, sh = 0;
        const handle = panel.querySelector('.tlx-resize');
        
        handle.addEventListener('pointerdown', e => {
            rez = true;
            sw = panel.offsetWidth;
            sh = panel.offsetHeight;
            sx = e.clientX;
            sy = e.clientY;
            handle.setPointerCapture(e.pointerId);
        });
        
        handle.addEventListener('pointermove', e => {
            if (!rez) return;
            const w = Math.min(Math.max(360, sw + (e.clientX - sx)), window.innerWidth - 16);
            const h = Math.min(Math.max(280, sh + (e.clientY - sy)), window.innerHeight - 16);
            panel.style.width = w + 'px';
            panel.style.height = h + 'px';
        });
        
        handle.addEventListener('pointerup', () => rez = false);
        
        // 3. Akordeon toggle
        const sections = panel.querySelectorAll('.tlx-section');
        sections.forEach(section => {
            const sectionHeader = section.querySelector('.tlx-section__header');
            const toggle = section.querySelector('.tlx-section__toggle');
            
            sectionHeader.addEventListener('click', () => {
                const isExpanded = section.getAttribute('aria-expanded') === 'true';
                section.setAttribute('aria-expanded', !isExpanded);
                toggle.textContent = isExpanded ? '▶' : '▼';
            });
        });
        
        // 4. Kontrol butonları
        const closeBtn = panel.querySelector('.tlx-panel__close');
        const minimizeBtn = panel.querySelector('.tlx-panel__minimize');
        const pinBtn = panel.querySelector('.tlx-panel__pin');
        
        closeBtn.addEventListener('click', () => {
            console.log('[TLX Dashboard] Close button clicked');
            document.body.style.overflow = ''; // Scroll'u geri aç
            panelRoot.remove();
        });
        
        minimizeBtn.addEventListener('click', () => {
            const body = panel.querySelector('.tlx-panel__body');
            const isMinimized = body.style.display === 'none';
            body.style.display = isMinimized ? 'block' : 'none';
            minimizeBtn.textContent = isMinimized ? '▼' : '▲';
        });
        
        pinBtn.addEventListener('click', () => {
            pinBtn.classList.toggle('pinned');
            pinBtn.textContent = pinBtn.classList.contains('pinned') ? '📍' : '📌';
        });
        
        // 5. ESC tuşu ile kapat
        const escHandler = (e) => {
            if (e.key === 'Escape') {
                document.body.style.overflow = '';
                panelRoot.remove();
                document.removeEventListener('keydown', escHandler);
            }
        };
        document.addEventListener('keydown', escHandler);
        
        // 6. Pencere yeniden boyutlanınca panel'i ekran içinde tut
        const resizeHandler = () => {
            const { x, y } = this.clampToViewport(
                parseInt(panel.style.left) || 0,
                parseInt(panel.style.top) || 0,
                panel.offsetWidth,
                panel.offsetHeight
            );
            panel.style.left = x + 'px';
            panel.style.top = y + 'px';
        };
        window.addEventListener('resize', resizeHandler);
        
        console.log('[TLX Dashboard] Panel interactions setup completed');
    }
    
    // Panel'i viewport içinde tut (taşmayı engelle)
    clampToViewport(x, y, w, h) {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        
        // Panel genişliği viewport'tan büyükse, genişliği sınırla
        const maxWidth = Math.min(w, vw - 16);
        const maxHeight = Math.min(h, vh - 16);
        
        // X pozisyonu: panel sağa taşmasın
        let clampedX = Math.min(Math.max(8, x), vw - maxWidth - 8);
        
        // Y pozisyonu: panel aşağı taşmasın
        let clampedY = Math.min(Math.max(8, y), vh - maxHeight - 8);
        
        return { 
            x: clampedX, 
            y: clampedY,
            width: maxWidth,
            height: maxHeight
        };
    }

    // Gelişmiş loglama ve izleme sistemi
    logDataConsistency(action, details = {}) {
        const logEntry = {
            timestamp: new Date().toISOString(),
            action: action,
            snapshotId: this.currentSnapshotId,
            requestSequence: this.lastRequestSequence,
            recordCount: this.records.length,
            dataFreshness: this.dataConsistency.dataFreshness,
            timezone: this.dataConsistency.timezone,
            details: details
        };
        
        console.log(`[TLX Data Consistency] ${action}:`, logEntry);
        
        // Local storage'a log kaydet (son 100 log)
        this.saveLogEntry(logEntry);
    }
    
    // Log kaydını local storage'a kaydet
    saveLogEntry(logEntry) {
        try {
            const logs = JSON.parse(localStorage.getItem('tlx-consistency-logs') || '[]');
            logs.push(logEntry);
            
            // Son 100 log'u tut
            if (logs.length > 100) {
                logs.splice(0, logs.length - 100);
            }
            
            localStorage.setItem('tlx-consistency-logs', JSON.stringify(logs));
        } catch (error) {
            console.error('[TLX] Failed to save log entry:', error);
        }
    }
    
    // Log'ları temizle
    clearLogs() {
        localStorage.removeItem('tlx-consistency-logs');
        console.log('[TLX] Consistency logs cleared');
    }
    
    // Log'ları export et
    exportLogs() {
        try {
            const logs = JSON.parse(localStorage.getItem('tlx-consistency-logs') || '[]');
            if (logs.length === 0) {
                // Uyarı popup'ı kaldırıldı - sadece console'da log
            console.warn('[TLX] No logs to export');
                return;
            }
            
            const exportData = {
                exportInfo: {
                    timestamp: new Date().toISOString(),
                    totalLogs: logs.length,
                    exportType: 'consistency_logs',
                    version: '3.9.0'
                },
                logs: logs
            };
            
            const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `tlx-consistency-logs-${Date.now()}.json`;
            a.click();
            URL.revokeObjectURL(url);
            
            this.showToast(`${logs.length} log kaydı export edildi`, 'success');
            
        } catch (error) {
            console.error('[TLX] Failed to export logs:', error);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Log export error');
        }
    }
    
    // Veri tutarlılığı raporu göster
    showConsistencyReport() {
        const logs = JSON.parse(localStorage.getItem('tlx-consistency-logs') || '[]');
        
        if (logs.length === 0) {
            // Uyarı popup'ı kaldırıldı - sadece console'da log
            console.info('[TLX] No log records yet');
            return;
        }
        
        // Son 24 saatteki log'ları analiz et
        const last24h = logs.filter(log => {
            const logTime = new Date(log.timestamp);
            const now = new Date();
            return (now - logTime) <= 24 * 60 * 60 * 1000;
        });
        
        const report = {
            totalLogs: logs.length,
            last24hLogs: last24h.length,
            lastSnapshotId: this.currentSnapshotId,
            dataFreshness: this.dataConsistency.dataFreshness,
            timezone: this.dataConsistency.timezone,
            lastUpdate: this.dataConsistency.lastUpdate
        };
        
        console.log('[TLX] Consistency Report:', report);
        
        // Modal'da raporu göster
        this.showConsistencyReportModal(report);
    }
    
    // Tutarlılık raporu modal'ını göster
    showConsistencyReportModal(report) {
        const modal = document.createElement('div');
        modal.className = 'modal consistency-report-modal';
        modal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3>Veri Tutarlılığı Raporu</h3>
                    <button class="modal-close" onclick="this.closest('.modal').remove()">×</button>
                </div>
                <div class="modal-body">
                    <div class="report-grid">
                        <div class="report-item">
                            <label>Toplam Log:</label>
                            <span>${report.totalLogs}</span>
                        </div>
                        <div class="report-item">
                            <label>Son 24 Saat:</label>
                            <span>${report.last24hLogs}</span>
                        </div>
                        <div class="report-item">
                            <label>Son Snapshot ID:</label>
                            <span>${report.lastSnapshotId || 'N/A'}</span>
                        </div>
                        <div class="report-item">
                            <label>Veri Tazeliği:</label>
                            <span>${report.dataFreshness}</span>
                        </div>
                        <div class="report-item">
                            <label>Zaman Dilimi:</label>
                            <span>${report.timezone}</span>
                        </div>
                        <div class="report-item">
                            <label>Son Güncelleme:</label>
                            <span>${report.lastUpdate ? new Date(report.lastUpdate).toLocaleString('tr-TR') : 'N/A'}</span>
                        </div>
                    </div>
                </div>
                <div class="modal-footer">
                    <button class="btn btn-primary" onclick="tlxRecords.exportLogs()">Log'ları Export Et</button>
                    <button class="btn btn-secondary" onclick="this.closest('.modal').remove()">Kapat</button>
                </div>
            </div>
        `;
        
        document.body.appendChild(modal);
        setTimeout(() => modal.classList.add('show'), 10);
    }

    // Veri tutarlılığı test butonları ekle
    addConsistencyTestButtons() {
        // Test paneli kaldırıldı - kullanıcı deneyimi için gerekli değil
        console.log('[TLX] Test paneli kaldırıldı - kullanıcı deneyimi iyileştirildi');
        return;
    }
    
    // Atomik güncelleme test
    async testAtomicUpdate() {
        // Test fonksiyonu kaldırıldı
        return;
    }
    
    // Aksiyon sistemi test
    async testActionSystem() {
        // Test fonksiyonu kaldırıldı
        return;
    }

    // Aksiyon tabanlı veri güncelleme sistemi
    async executeAction(actionType, data = {}) {
        const actionDef = this.actionDefinitions[actionType];
        if (!actionDef) {
            throw new Error(`Bilinmeyen aksiyon türü: ${actionType}`);
        }
        
        console.log(`[TLX] Executing action: ${actionType} (${actionDef.type})`);
        
        // Aksiyon log'u
        this.logDataConsistency('action_execution_start', {
            actionType,
            actionCategory: actionDef.type,
            description: actionDef.description,
            data
        });
        
        try {
            let result;
            
            if (actionDef.type === this.actionTypes.READ_ONLY) {
                // Okuma işlemi - veri değiştirmez
                result = await this.executeReadOnlyAction(actionType, data);
                
                // READ_ONLY aksiyonlar metrikleri değiştirmez
                console.log(`[TLX] Read-only action completed: ${actionType}`);
                
            } else if (actionDef.type === this.actionTypes.MUTATION) {
                // Mutasyon işlemi - veri değiştirir
                result = await this.executeMutationAction(actionType, data);
                
                // MUTATION aksiyonlar sonrası dashboard'ı yenile
                await this.updateDashboardAtomic();
                
                console.log(`[TLX] Mutation action completed: ${actionType}, dashboard refreshed`);
            }
            
            // Başarılı aksiyon log'u
            this.logDataConsistency('action_execution_success', {
                actionType,
                actionCategory: actionDef.type,
                result
            });
            
            return result;
            
        } catch (error) {
            console.error(`[TLX] Action execution failed: ${actionType}`, error);
            
            // Hata log'u
            this.logDataConsistency('action_execution_error', {
                actionType,
                actionCategory: actionDef.type,
                error: error.message,
                stack: error.stack
            });
            
            throw error;
        }
    }
    
    // Okuma aksiyonlarını yürüt
    async executeReadOnlyAction(actionType, data) {
        switch (actionType) {
            case 'copy':
                return this.fallbackCopy(data.selector);
                
            case 'export':
                return this.showExportMenu();
                
            case 'refresh':
                // Refresh için doğrudan dashboard güncelleme - döngüsel bağımlılığı önle
                return await this.updateDashboardAtomic();
                
            default:
                throw new Error(`Desteklenmeyen okuma aksiyonu: ${actionType}`);
        }
    }
    
    // Mutasyon aksiyonlarını yürüt
    async executeMutationAction(actionType, data) {
        switch (actionType) {
            case 'import':
                return await this.importRecordsDirect();
                
            case 'delete':
                return await this.deleteSelectedRecordsDirect();
                
            default:
                throw new Error(`Desteklenmeyen mutasyon aksiyonu: ${actionType}`);
        }
    }

    // Export menüsünü göster
    showExportMenu() {
        console.log('[TLX Dashboard] Show export menu');
        
        // Export modal'ı oluştur - Yeni Profesyonel Tasarım
        const exportModal = document.createElement('div');
        exportModal.className = 'modal export-modal';
        exportModal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3>📤 Veri Dışa Aktar</h3>
                    <button class="modal-close" id="export-modal-close">×</button>
                </div>
                <div class="modal-body">
                    <div class="export-description">
                        <p>Hangi kayıtları dışa aktarmak istiyorsunuz?</p>
                    </div>
                    <div class="export-options">
                        <button class="export-btn export-btn-all" data-type="all">
                            <div class="export-btn-content">
                                <div class="export-icon">📊</div>
                                <div class="export-text">
                                    <span class="export-title">Tüm Kayıtlar</span>
                                    <span class="export-subtitle">Veritabanındaki tüm locator kayıtları</span>
                                </div>
                                <div class="export-count">${this.records.length} kayıt</div>
                            </div>
                        </button>
                        <button class="export-btn export-btn-filtered" data-type="filtered">
                            <div class="export-btn-content">
                                <div class="export-icon">🔍</div>
                                <div class="export-text">
                                    <span class="export-title">Filtrelenmiş Kayıtlar</span>
                                    <span class="export-subtitle">Aktif filtrelerle eşleşen kayıtlar</span>
                                </div>
                                <div class="export-count">${this.filteredRecords.length} kayıt</div>
                            </div>
                        </button>
                        <button class="export-btn export-btn-selected" data-type="selected">
                            <div class="export-btn-content">
                                <div class="export-icon">✅</div>
                                <div class="export-text">
                                    <span class="export-title">Seçili Kayıtlar</span>
                                    <span class="export-subtitle">Manuel olarak seçilen kayıtlar</span>
                                </div>
                                <div class="export-count">0 kayıt</div>
                            </div>
                        </button>
                    </div>
                </div>
                <div class="modal-footer">
                    <button class="btn btn-secondary" id="export-modal-cancel">İptal</button>
                    <button class="btn btn-primary" id="export-modal-close-btn">Kapat</button>
                </div>
            </div>
        `;
        
        document.body.appendChild(exportModal);
        
        // Export modal event listener'larını ekle
        this.setupExportModalListeners(exportModal);
        
        // Export butonlarına event listener ekle
        const exportButtons = exportModal.querySelectorAll('.export-btn');
        exportButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                const exportType = btn.dataset.type;
                this.handleExportDirect(exportType);
                exportModal.remove();
            });
        });
        
        // Seçili kayıt sayısını güncelle
        const selectedCount = document.querySelectorAll('#data-table tbody tr.selected').length;
        const selectedBtn = exportModal.querySelector('[data-type="selected"] .export-count');
        if (selectedBtn) {
            selectedBtn.textContent = `${selectedCount} kayıt`;
        }
        
        // Export modal CSS'ini ekle
        this.addExportModalCSS();
        
        // Modal'ı göster
        setTimeout(() => exportModal.classList.add('show'), 10);
    }
    
    // Export modal event listener'larını kur
    setupExportModalListeners(exportModal) {
        console.log('[TLX Dashboard] Setting up export modal listeners');
        
        // Kapat butonu (X)
        const closeBtn = exportModal.querySelector('#export-modal-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                this.closeExportModal(exportModal);
            });
        }
        
        // İptal butonu
        const cancelBtn = exportModal.querySelector('#export-modal-cancel');
        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                this.closeExportModal(exportModal);
            });
        }
        
        // Kapat butonu (footer)
        const closeFooterBtn = exportModal.querySelector('#export-modal-close-btn');
        if (closeFooterBtn) {
            closeFooterBtn.addEventListener('click', () => {
                this.closeExportModal(exportModal);
            });
        }
        
        // Modal dışına tıklama
        exportModal.addEventListener('click', (e) => {
            if (e.target === exportModal) {
                this.closeExportModal(exportModal);
            }
        });
        
        // ESC tuşu ile kapatma
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && exportModal.classList.contains('show')) {
                this.closeExportModal(exportModal);
            }
        });
        
        console.log('[TLX Dashboard] Export modal listeners setup completed');
    }
    
    // Export modal CSS'ini ekle
    addExportModalCSS() {
        if (document.getElementById('export-modal-css')) return; // Zaten eklenmiş
        
        const style = document.createElement('style');
        style.id = 'export-modal-css';
        style.textContent = `
            .export-modal {
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0, 0, 0, 0.5);
                display: flex;
                align-items: center;
                justify-content: center;
                z-index: 10000;
                opacity: 0;
                transition: opacity 0.3s ease;
            }
            
            .export-modal.show {
                opacity: 1;
            }
            
            .export-modal .modal-content {
                background: white;
                border-radius: 16px;
                box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
                max-width: 600px;
                width: 90%;
                max-height: 80vh;
                overflow: hidden;
                transform: scale(0.9);
                transition: transform 0.3s ease;
            }
            
            .export-modal.show .modal-content {
                transform: scale(1);
            }
            
            .export-modal .modal-header {
                background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                color: white;
                padding: 24px 32px;
                border-radius: 16px 16px 0 0;
                display: flex;
                justify-content: space-between;
                align-items: center;
            }
            
            .export-modal .modal-header h3 {
                margin: 0;
                font-size: 24px;
                font-weight: 600;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            }
            
            .export-modal .modal-close {
                background: rgba(255, 255, 255, 0.2);
                border: none;
                color: white;
                font-size: 24px;
                width: 40px;
                height: 40px;
                border-radius: 50%;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                transition: all 0.2s ease;
            }
            
            .export-modal .modal-close:hover {
                background: rgba(255, 255, 255, 0.3);
                transform: scale(1.1);
            }
            
            .export-modal .modal-body {
                padding: 32px;
            }
            
            .export-description {
                text-align: center;
                margin-bottom: 32px;
            }
            
            .export-description p {
                margin: 0;
                font-size: 16px;
                color: #6b7280;
                font-weight: 500;
            }
            
            .export-options {
                display: flex;
                flex-direction: column;
                gap: 16px;
            }
            
            .export-btn {
                background: white;
                border: 2px solid #e5e7eb;
                border-radius: 12px;
                padding: 20px;
                cursor: pointer;
                transition: all 0.3s ease;
                text-align: left;
                position: relative;
                overflow: hidden;
            }
            
            .export-btn:hover {
                border-color: #3b82f6;
                transform: translateY(-2px);
                box-shadow: 0 8px 25px rgba(59, 130, 246, 0.15);
            }
            
            .export-btn:active {
                transform: translateY(0);
            }
            
            .export-btn-content {
                display: flex;
                align-items: center;
                gap: 16px;
            }
            
            .export-icon {
                font-size: 32px;
                width: 48px;
                height: 48px;
                display: flex;
                align-items: center;
                justify-content: center;
                background: #f3f4f6;
                border-radius: 12px;
                flex-shrink: 0;
            }
            
            .export-text {
                flex: 1;
                display: flex;
                flex-direction: column;
                gap: 4px;
            }
            
            .export-title {
                font-size: 18px;
                font-weight: 600;
                color: #111827;
                margin: 0;
            }
            
            .export-subtitle {
                font-size: 14px;
                color: #6b7280;
                margin: 0;
                font-weight: 400;
            }
            
            .export-count {
                background: #3b82f6;
                color: white;
                padding: 8px 16px;
                border-radius: 20px;
                font-size: 14px;
                font-weight: 600;
                white-space: nowrap;
                flex-shrink: 0;
            }
            
            .export-modal .modal-footer {
                background: #f9fafb;
                padding: 24px 32px;
                display: flex;
                justify-content: flex-end;
                gap: 16px;
                border-top: 1px solid #e5e7eb;
            }
            
            .export-modal .btn {
                padding: 12px 24px;
                border-radius: 8px;
                font-size: 16px;
                font-weight: 500;
                cursor: pointer;
                transition: all 0.2s ease;
                border: none;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            }
            
            .export-modal .btn-secondary {
                background: #f3f4f6;
                color: #374151;
                border: 1px solid #d1d5db;
            }
            
            .export-modal .btn-secondary:hover {
                background: #e5e7eb;
                border-color: #9ca3af;
            }
            
            .export-modal .btn-primary {
                background: #3b82f6;
                color: white;
            }
            
            .export-modal .btn-primary:hover {
                background: #2563eb;
                transform: translateY(-1px);
            }
            
            /* Responsive tasarım */
            @media (max-width: 768px) {
                .export-modal .modal-content {
                    width: 95%;
                    margin: 20px;
                }
                
                .export-modal .modal-header,
                .export-modal .modal-body,
                .export-modal .modal-footer {
                    padding: 20px;
                }
                
                .export-btn-content {
                    flex-direction: column;
                    text-align: center;
                    gap: 12px;
                }
                
                .export-icon {
                    width: 40px;
                    height: 40px;
                    font-size: 24px;
                }
                
                .export-title {
                    font-size: 16px;
                }
                
                .export-subtitle {
                    font-size: 13px;
                }
            }
        `;
        
        document.head.appendChild(style);
        console.log('[TLX Dashboard] Export modal CSS added');
    }
    
    // Export modal'ını kapat
    closeExportModal(modal) {
        if (modal && modal.parentElement) {
            modal.classList.remove('show');
            setTimeout(() => {
                if (modal.parentElement) {
                    modal.remove();
                }
            }, 300);
            console.log('[TLX Dashboard] Export modal closed');
        }
    }
    
    // Export işlemini doğrudan yürüt
    handleExportDirect(type) {
        console.log('[TLX Dashboard] Direct export execution:', type);
        
        try {
            let exportData = [];
            
            switch (type) {
                case 'all':
                    exportData = this.records;
                    break;
                case 'filtered':
                    exportData = this.filteredRecords;
                    break;
                case 'selected':
                    const selectedRows = document.querySelectorAll('#data-table tbody tr.selected');
                    exportData = selectedRows.map(row => {
                        const index = parseInt(row.dataset.index);
                        return this.records[index];
                    }).filter(Boolean);
                    break;
                default:
                    // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Invalid export type');
                    return;
            }
            
            if (exportData.length === 0) {
                // Uyarı popup'ı kaldırıldı - sadece console'da log
            console.warn('[TLX] No records to export');
                return;
            }
            
            // JSON dosyası oluştur ve indir
            const exportInfo = {
                timestamp: new Date().toISOString(),
                totalRecords: exportData.length,
                exportType: type,
                version: '3.9.0'
            };
            
            const finalData = {
                exportInfo,
                records: exportData
            };
            
            const blob = new Blob([JSON.stringify(finalData, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `tlx-export-${type}-${Date.now()}.json`;
            a.click();
            URL.revokeObjectURL(url);
            
            this.showToast(`${exportData.length} kayıt export edildi`, 'success');
            console.log('[TLX Dashboard] Export completed:', exportData.length, 'records');
            
        } catch (error) {
            console.error('[TLX Dashboard] Export error:', error);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Export error:', error.message);
        }
    }
    
    // Yardım modal'ını göster - 3 Locator Stratejisi
    showHelpModal() {
        console.log('[TLX Dashboard] Show help modal');
        
        const helpModal = document.createElement('div');
        helpModal.className = 'modal help-modal';
        helpModal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3>🎯 Locator Stratejileri</h3>
                    <button class="modal-close" id="help-modal-close">×</button>
                </div>
                <div class="modal-body">
                    <div class="strategy-grid">
                        <div class="strategy-card quick">
                            <div class="strategy-header">
                                <span class="strategy-icon">⚡</span>
                                <h4>Quick Locator</h4>
                            </div>
                            <div class="strategy-content">
                                <div class="strategy-description">
                                    <strong>Özellik:</strong> Hızlı ve Basit CSS selector'ları
                                </div>
                                <ul class="strategy-features">
                                    <li>• <code>data-testid</code> öncelikli</li>
                                    <li>• Kısa class/id kombinasyonları</li>
                                    <li>• Hızlı test yazımı için ideal</li>
                                    <li>• Basit sayfalarda yüksek güvenilirlik</li>
                                </ul>
                                <div class="usage-scenario">
                                    <strong>🎯 Kullanım Alanı:</strong> Smoke test, prototip, hızlı doğrulama
                                </div>
                                <div class="reliability-section">
                                    <div class="reliability-header">
                                        <span class="reliability-label">Güvenilirlik Skoru:</span>
                                        <span class="reliability-score">%95</span>
                                    </div>
                                    <div class="reliability-bar">
                                        <div class="reliability-progress" style="width: 95%"></div>
                                    </div>
                                    <div class="reliability-badge badge-high">YÜKSEK</div>
                                    <div class="reliability-note">
                                        <small>💡 Değişken test ortamlarında bu skor farklılaşabilir</small>
                                    </div>
                                </div>
                            </div>
                        </div>
                        
                        <div class="strategy-card robust">
                            <div class="strategy-header">
                                <span class="strategy-icon">🛡️</span>
                                <h4>Robust Locator</h4>
                            </div>
                            <div class="strategy-content">
                                <div class="strategy-description">
                                    <strong>Özellik:</strong> Dayanıklı ve Güvenilir selector'lar
                                </div>
                                <ul class="strategy-features">
                                    <li>• Semantic HTML elementleri</li>
                                    <li>• ARIA role + accessible name</li>
                                    <li>• Parent-child context kullanır</li>
                                    <li>• Karmaşık sayfalarda güvenilir</li>
                                </ul>
                                <div class="usage-scenario">
                                    <strong>🎯 Kullanım Alanı:</strong> Regression test, CI/CD, uzun ömürlü testler
                                </div>
                                <div class="reliability-section">
                                    <div class="reliability-header">
                                        <span class="reliability-label">Güvenilirlik Skoru:</span>
                                        <span class="reliability-score">%98</span>
                                    </div>
                                    <div class="reliability-bar">
                                        <div class="reliability-progress" style="width: 98%"></div>
                                    </div>
                                    <div class="reliability-badge badge-high">YÜKSEK</div>
                                    <div class="reliability-note">
                                        <small>💡 Değişken test ortamlarında bu skor farklılaşabilir</small>
                                    </div>
                                </div>
                            </div>
                        </div>
                        
                        <div class="strategy-card ai">
                            <div class="strategy-header">
                                <span class="strategy-icon">🤖</span>
                                <h4>AI-Healed Locator</h4>
                            </div>
                            <div class="strategy-content">
                                <div class="strategy-description">
                                    <strong>Özellik:</strong> Yapay Zeka Destekli otomatik iyileştirme
                                </div>
                                <ul class="strategy-features">
                                    <li>• Machine learning tabanlı analiz</li>
                                    <li>• Otomatik selector iyileştirme</li>
                                    <li>• Hata tespiti ve düzeltme</li>
                                    <li>• Sürekli öğrenme ve adaptasyon</li>
                                </ul>
                                <div class="usage-scenario">
                                    <strong>🎯 Kullanım Alanı:</strong> Dinamik projeler, sık değişim, büyük test suite'ler
                                </div>
                                <div class="reliability-section">
                                    <div class="reliability-header">
                                        <span class="reliability-label">Güvenilirlik Skoru:</span>
                                        <span class="reliability-score">%92</span>
                                    </div>
                                    <div class="reliability-bar">
                                        <div class="reliability-progress" style="width: 92%"></div>
                                    </div>
                                    <div class="reliability-badge badge-high">YÜKSEK</div>
                                    <div class="reliability-note">
                                        <small>💡 Değişken test ortamlarında bu skor farklılaşabilir</small>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    
                    <div class="help-footer">
                        <div class="tip-box">
                            <strong>💡 İpucu:</strong> Test senaryonuzun karmaşıklığına göre strateji seçin. 
                            Basit testler için Quick, karmaşık senaryolar için Robust, sürekli iyileştirme için AI-Healed.
                        </div>
                        <div class="comparison-table">
                            <h4>📊 Strateji Karşılaştırması</h4>
                            <div class="comparison-grid">
                                <div class="comparison-header">
                                    <span>Strateji</span>
                                    <span>Hız</span>
                                    <span>Stabilite</span>
                                    <span>Bakım</span>
                                </div>
                                <div class="comparison-row">
                                    <span>Quick</span>
                                    <span class="rating high">⚡⚡⚡⚡⚡</span>
                                    <span class="rating medium">⚡⚡⚡</span>
                                    <span class="rating low">Düşük</span>
                                </div>
                                <div class="comparison-row">
                                    <span>Robust</span>
                                    <span class="span class="rating medium">⚡⚡⚡</span>
                                    <span class="rating high">⚡⚡⚡⚡⚡</span>
                                    <span class="rating medium">Orta</span>
                                </div>
                                <div class="comparison-row">
                                    <span>AI-Healed</span>
                                    <span class="rating high">⚡⚡⚡⚡</span>
                                    <span class="rating high">⚡⚡⚡⚡</span>
                                    <span class="rating high">Yüksek</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="modal-footer">
                    <button class="btn btn-primary" id="help-modal-understood">Anladım</button>
                </div>
            </div>
        `;
        
        document.body.appendChild(helpModal);
        
        // Event listener'ları ekle
        const closeBtn = helpModal.querySelector('#help-modal-close');
        const understoodBtn = helpModal.querySelector('#help-modal-understood');
        
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                this.closeHelpModal(helpModal);
            });
        }
        
        if (understoodBtn) {
            understoodBtn.addEventListener('click', () => {
                this.closeHelpModal(helpModal);
            });
        }
        
        // Modal dışına tıklayınca kapat
        helpModal.addEventListener('click', (e) => {
            if (e.target === helpModal) {
                this.closeHelpModal(helpModal);
            }
        });
        
        // ESC tuşu ile kapat
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.closeHelpModal(helpModal);
            }
        });
        
        // Modal'ı göster
        setTimeout(() => helpModal.classList.add('show'), 10);
        
        // CSS stillerini ekle
        this.addHelpModalCSS();
        
        console.log('[TLX Dashboard] Help modal event listeners added');
    }
    
    // Yardım modal'ını kapat
    closeHelpModal(helpModal) {
        if (helpModal && helpModal.parentNode) {
            helpModal.classList.remove('show');
            setTimeout(() => {
                if (helpModal.parentNode) {
                    helpModal.parentNode.removeChild(helpModal);
                }
            }, 300); // CSS transition için bekle
        }
    }
    
    // Yardım modal CSS stillerini ekle
    addHelpModalCSS() {
        if (document.getElementById('help-modal-css')) return;
        
        const style = document.createElement('style');
        style.id = 'help-modal-css';
        style.textContent = `
            .help-modal {
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0, 0, 0, 0.5);
                display: flex;
                align-items: center;
                justify-content: center;
                z-index: 10000;
                opacity: 0;
                visibility: hidden;
                transition: all 0.3s ease;
            }
            
            .help-modal.show {
                opacity: 1;
                visibility: visible;
            }
            
            .help-modal .modal-content {
                max-width: 900px;
                width: 90%;
                background: white;
                border-radius: 12px;
                box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04);
                transform: scale(0.9);
                transition: transform 0.3s ease;
            }
            
            .help-modal.show .modal-content {
                transform: scale(1);
            }
            
            .modal-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 20px 24px;
                border-bottom: 1px solid #e5e7eb;
            }
            
            .modal-header h3 {
                margin: 0;
                color: #1f2937;
                font-size: 20px;
                font-weight: 600;
            }
            
            .modal-close {
                background: none;
                border: none;
                font-size: 24px;
                color: #6b7280;
                cursor: pointer;
                padding: 4px;
                border-radius: 4px;
                transition: all 0.2s ease;
            }
            
            .modal-close:hover {
                background: #f3f4f6;
                color: #374151;
            }
            
            .modal-body {
                padding: 24px;
            }
            
            .modal-footer {
                padding: 20px 24px;
                border-top: 1px solid #e5e7eb;
                display: flex;
                justify-content: flex-end;
            }
            
            .btn {
                padding: 10px 20px;
                border: none;
                border-radius: 6px;
                font-size: 14px;
                font-weight: 500;
                cursor: pointer;
                transition: all 0.2s ease;
            }
            
            .btn-primary {
                background: #3b82f6;
                color: white;
            }
            
            .btn-primary:hover {
                background: #2563eb;
                transform: translateY(-1px);
            }
            
            .strategy-grid {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
                gap: 20px;
                margin: 20px 0;
            }
            
            .strategy-card {
                border: 1px solid #e2e8f0;
                border-radius: 12px;
                padding: 20px;
                background: #ffffff;
                transition: all 0.3s ease;
                box-shadow: 0 2px 4px rgba(0,0,0,0.1);
                position: relative;
            }
            
            .strategy-card:hover {
                transform: translateY(-2px);
                box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            }
            
            .strategy-card.quick {
                border-left: 4px solid #10b981;
            }
            
            .strategy-card.robust {
                border-left: 4px solid #3b82f6;
            }
            
            .strategy-card.ai {
                border-left: 4px solid #8b5cf6;
            }
            
            .strategy-header {
                display: flex;
                align-items: center;
                gap: 12px;
                margin-bottom: 16px;
                padding-bottom: 16px;
                border-bottom: 1px solid #f3f4f6;
            }
            
            .strategy-icon {
                font-size: 24px;
            }
            
            .strategy-header h4 {
                margin: 0;
                color: #1f2937;
                font-size: 18px;
                font-weight: 600;
            }
            
            .strategy-description {
                margin-bottom: 16px;
                padding: 12px;
                background: #f8fafc;
                border-radius: 8px;
                border-left: 3px solid #3b82f6;
                                color: #374151;
                line-height: 1.5;
            }
            
            .strategy-features {
                margin: 0 0 16px 0;
                padding-left: 20px;
                color: #6b7280;
                line-height: 1.6;
            }
            
            .strategy-features li {
                margin-bottom: 12px;
                line-height: 1.8;
            }
            
            .strategy-features code {
                background: #f3f4f6;
                padding: 2px 6px;
                border-radius: 4px;
                font-family: 'Monaco', 'Menlo', monospace;
                font-size: 12px;
                color: #374151;
            }
            
            .usage-scenario {
                margin: 16px 0;
                padding: 16px;
                background: #fef3c7;
                border-radius: 8px;
                border-left: 3px solid #f59e0b;
                color: #92400e;
                line-height: 1.6;
                font-size: 16px;
                font-weight: 500;
            }
            
            .reliability-section {
                margin-top: 20px;
                padding-top: 20px;
                border-top: 2px solid #e5e7eb;
            }
            
            .reliability-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 8px;
            }
            
            .reliability-label {
                font-size: 14px;
                color: #6b7280;
                font-weight: 500;
            }
            
            .reliability-score {
                font-size: 16px;
                font-weight: 600;
                                color: #059669;
            }
            
            .reliability-bar {
                width: 100%;
                height: 8px;
                background: #e5e7eb;
                border-radius: 4px;
                margin-bottom: 12px;
                overflow: hidden;
            }
            
            .reliability-progress {
                height: 100%;
                background: linear-gradient(90deg, #10b981, #059669);
                border-radius: 4px;
                                transition: width 0.8s ease;
            }
            
            .reliability-badge {
                display: inline-block;
                padding: 6px 12px;
                border-radius: 20px;
                font-size: 11px;
                font-weight: 600;
                text-transform: uppercase;
                letter-spacing: 0.5px;
                text-align: center;
                margin-bottom: 8px;
            }
            
            .reliability-note {
                text-align: center;
                color: #6b7280;
                font-style: italic;
                padding: 8px;
                background: #f9fafb;
                border-radius: 6px;
                border: 1px solid #e5e7eb;
            }
            
            .reliability-note small {
                font-size: 12px;
                line-height: 1.4;
            }
            
            .badge-high {
                background: #dcfce7;
                color: #166534;
                border: 1px solid #bbf7d0;
            }
            
            .help-footer {
                margin-top: 32px;
                padding-top: 24px;
                border-top: 2px solid #e5e7eb;
            }
            
            .tip-box {
                background: #fef3c7;
                border: 1px solid #fde68a;
                                border-radius: 8px;
                padding: 16px;
                color: #92400e;
                line-height: 1.6;
                margin-bottom: 24px;
            }
            
            .comparison-table {
                background: #f8fafc;
                border-radius: 12px;
                padding: 20px;
                border: 1px solid #e2e8f0;
            }
            
            .comparison-table h4 {
                margin: 0 0 16px 0;
                color: #1f2937;
                font-size: 16px;
                font-weight: 600;
                text-align: center;
            }
            
            .comparison-grid {
                display: grid;
                grid-template-columns: 1fr 1fr 1fr 1fr;
                gap: 12px;
                                font-size: 14px;
            }
            
            .comparison-header {
                font-weight: 600;
                color: #374151;
                padding: 8px;
                background: #e5e7eb;
                border-radius: 6px;
                text-align: center;
            }
            
            .comparison-row {
                display: contents;
            }
            
            .comparison-row span {
                padding: 8px;
                text-align: center;
                border-radius: 4px;
                background: white;
                border: 1px solid #f3f4f6;
            }
            
            .comparison-row span:first-child {
                font-weight: 600;
                color: #1f2937;
                background: #f9fafb;
            }
            
            .rating.high {
                color: #059669;
                font-weight: 600;
            }
            
            .rating.medium {
                color: #d97706;
                                font-weight: 600;
            }
            
            .rating.low {
                color: #dc2626;
                font-weight: 600;
            }
            
            /* Chart Tooltip Styles */
            .chart-tooltip {
                position: fixed;
                background: white;
                border: 1px solid #e5e7eb;
                border-radius: 8px;
                box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.1);
                padding: 12px;
                font-size: 14px;
                z-index: 10000;
                max-width: 250px;
                pointer-events: none;
            }
            
            .tooltip-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                margin-bottom: 8px;
                padding-bottom: 8px;
                                border-bottom: 1px solid #f3f4f6;
            }
            
            .anomaly-badge {
                font-size: 16px;
                animation: pulse 2s infinite;
            }
            
            @keyframes pulse {
                0%, 100% { opacity: 1; }
                50% { opacity: 0.5; }
            }
            
            .tooltip-content {
                line-height: 1.5;
            }
            
            .tooltip-value {
                margin-bottom: 6px;
                color: #374151;
            }
            
            .tooltip-change {
                margin-bottom: 6px;
                font-weight: 500;
            }
            
            .tooltip-change.positive {
                color: #059669;
            }
            
            .tooltip-change.negative {
                color: #dc2626;
            }
            
            .tooltip-anomaly {
                font-size: 12px;
                color: #d97706;
                                font-style: italic;
                background: #fef3c7;
                padding: 6px;
                border-radius: 4px;
                                margin-top: 6px;
            }
            
            /* Table Improvements */
            .table-header {
                position: sticky;
                top: 0;
                z-index: 10;
                background: white;
                box-shadow: 0 2px 4px rgba(0,0,0,0.1);
            }
            
            .bulk-operations {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 12px 16px;
                background: #f8fafc;
                border: 1px solid #e2e8f0;
                border-radius: 8px;
                margin-bottom: 16px;
            }
            
            .bulk-info {
                font-size: 14px;
                color: #374151;
                font-weight: 500;
            }
            
            .bulk-actions {
                display: flex;
                gap: 8px;
            }
            
            .btn-sm {
                padding: 6px 12px;
                font-size: 12px;
                border-radius: 6px;
            }
            
            .btn-outline {
                background: transparent;
                border: 1px solid #d1d5db;
                color: #374151;
            }
            
            .btn-outline:hover {
                background: #f9fafb;
                                border-color: #9ca3af;
            }
            
            .column-filters {
                margin-bottom: 16px;
            }
            
            .filter-chips {
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
                margin-bottom: 12px;
            }
            
            .filter-chip {
                display: flex;
                align-items: center;
                gap: 6px;
                padding: 6px 12px;
                background: #e0f2fe;
                border: 1px solid #0288d1;
                border-radius: 20px;
                font-size: 12px;
                                color: #0277bd;
            }
            
            .chip-remove {
                background: none;
                border: none;
                color: #0277bd;
                cursor: pointer;
                font-size: 16px;
                padding: 0;
                width: 16px;
                height: 16px;
                display: flex;
                                align-items: center;
                justify-content: center;
                                border-radius: 50%;
            }
            
            .chip-remove:hover {
                background: #0277bd;
                color: white;
            }
            
            .filter-actions {
                display: flex;
                justify-content: flex-end;
            }
            
            .filter-summary {
                display: none;
                margin-bottom: 16px;
            }
            
            .filter-summary-content {
                display: flex;
                align-items: center;
                gap: 8px;
                padding: 8px 12px;
                background: #fef3c7;
                border: 1px solid #f59e0b;
                border-radius: 6px;
                color: #92400e;
            }
            
            .filter-clear-btn {
                background: none;
                border: none;
                color: #92400e;
                text-decoration: underline;
                cursor: pointer;
                font-size: 12px;
                                padding: 0;
            }
            
            .filter-clear-btn:hover {
                color: #78350f;
            }
            
            /* Table Row Improvements */
            .table-row {
                min-height: 44px;
                display: flex;
                align-items: center;
                padding: 8px 16px;
                border-bottom: 1px solid #f3f4f6;
                transition: background-color 0.2s ease;
                            }
            
            .table-row:hover {
                background-color: #f9fafb;
            }
            
            .table-row:last-child {
                border-bottom: none;
            }
            
            /* Selector Column Truncation */
            .selector-cell {
                max-width: 300px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
                                position: relative;
            }
            
            .selector-cell:hover::after {
                content: attr(title);
                position: absolute;
                left: 0;
                top: 100%;
                background: #1f2937;
                color: white;
                padding: 8px;
                border-radius: 6px;
                font-size: 12px;
                white-space: normal;
                max-width: 400px;
                                z-index: 1000;
                box-shadow: 0 4px 12px rgba(0,0,0,0.3);
            }
            
            /* Sorting Icons */
            .sortable-header {
                cursor: pointer;
                user-select: none;
                position: relative;
                                padding-right: 20px;
            }
            
            .sortable-header::after {
                content: '↕';
                position: absolute;
                right: 8px;
                color: #9ca3af;
                                font-size: 12px;
            }
            
            .sortable-header.sort-asc::after {
                content: '↑';
                color: #3b82f6;
            }
            
            .sortable-header.sort-desc::after {
                content: '↓';
                                color: #3b82f6;
            }
            
            /* MatchCount Column Help */
            .matchcount-header {
                position: relative;
                cursor: help;
            }
            
            .matchcount-header::after {
                content: '?';
                position: absolute;
                right: -16px;
                top: 0;
                background: #6b7280;
                color: white;
                width: 16px;
                height: 16px;
                border-radius: 50%;
                display: flex;
                                align-items: center;
                justify-content: center;
                                font-size: 10px;
                                font-weight: bold;
            }
            
            .matchcount-header:hover::before {
                content: 'Aynı selector\'un eşleşme sayısı';
                position: absolute;
                                bottom: 100%;
                                left: 50%;
                                transform: translateX(-50%);
                                background: #1f2937;
                                color: white;
                                padding: 8px;
                                border-radius: 6px;
                                font-size: 12px;
                                white-space: nowrap;
                                z-index: 1000;
                                margin-bottom: 8px;
            }
            
            .matchcount-header:hover::after {
                content: '';
                position: absolute;
                                top: -8px;
                                left: 50%;
                                transform: translateX(-50%);
                                border: 4px solid transparent;
                                border-top-color: #1f2937;
            }
            
            @media (max-width: 768px) {
                .strategy-grid {
                    grid-template-columns: 1fr;
                }
                
                .help-modal .modal-content {
                    width: 95%;
                    margin: 20px;
                }
                
                .modal-header,
                .modal-body,
                .modal-footer {
                    padding: 16px;
                }
            }
        `;
        
        document.head.appendChild(style);
    }

    // Trend grafiğini güncelle - atomik veri ile
    updateChartsAtomic(metrics) {
        console.log('[TLX Dashboard] Update charts atomic with metrics:', metrics);
        
        // AYNI VERİ KAYNAĞI: Grafik ve tablo için tutarlılık kontrolü
        const totalRecords = metrics.totals.total_records;
        const actualRecords = this.records.length;
        
        console.log(`[TLX Dashboard] Chart-Table consistency check:`, {
            metricsTotal: totalRecords,
            actualRecords: actualRecords,
            difference: totalRecords - actualRecords,
            isConsistent: totalRecords === actualRecords
        });
        
        // Eğer tutarsızlık varsa, grafik verilerini yeniden hesapla
        if (totalRecords !== actualRecords) {
            console.warn(`[TLX Dashboard] Chart-Table inconsistency! Recalculating chart data...`);
            // Uyarı popup'ı kaldırıldı - sadece console'da log
            console.warn(`[TLX] Chart data recalculating: ${totalRecords} vs ${actualRecords}`);
        }
        
        // Trend grafiği için veri hazırla - AYNI KAYNAKTAN
        const trendData = this.calculateTrendData(metrics.range);
        
        // Y-ekseni tavanı için %15 tampon ekle
        const maxValue = Math.max(...trendData.map(d => d.count));
        const yAxisMax = Math.ceil(maxValue * 1.15);
        
        // X-etiket yoğunluğunu optimize et
        const xLabels = this.optimizeXAxisLabels(trendData, metrics.range);
        
        this.drawTrendChart(trendData, xLabels, yAxisMax, metrics);
        
        console.log('[TLX Dashboard] Charts updated with atomic data and consistency check');
    }
    
    // Trend verilerini hesapla - AYNI VERİ KAYNAĞI KULLAN
    calculateTrendData(range) {
        console.log('[TLX Dashboard] Calculate trend data from same source:', this.records.length, 'records');
        
        // AYNI VERİ KAYNAĞI: this.records kullan
        const trendData = [];
        const days = range === 'last_7_days' ? 7 : 30;
        
        for (let i = days - 1; i >= 0; i--) {
            const date = new Date();
            date.setDate(date.getDate() - i);
            const dateStr = date.toISOString().split('T')[0];
            
            // AYNI KAYNAKTAN: this.records'dan tarihe göre filtrele
            const dayRecords = this.records.filter(record => {
                if (!record || !record.ts) return false;
                const recordDate = new Date(record.ts).toISOString().split('T')[0];
                return recordDate === dateStr;
            });
            
            const count = dayRecords.length;
            trendData.push({
                date: dateStr,
                count: count,
                records: dayRecords // AYNI KAYNAK: Detay bilgileri de mevcut
            });
        }
        
        console.log(`[TLX Dashboard] Trend data calculated:`, {
            totalDays: days,
            totalRecords: trendData.reduce((sum, day) => sum + day.count, 0),
            sourceRecords: this.records.length,
            consistency: trendData.reduce((sum, day) => sum + day.count, 0) === this.records.length
        });
        
        return trendData;
    }
    
    // X-ekseni etiket yoğunluğunu optimize et
    optimizeXAxisLabels(trendData, range) {
        if (range === 'last_7_days') {
            // 7 günde her gün etiket
            return trendData.map(d => d.date);
        } else {
            // 30 günde 2-3 günde bir etiket (max 10 etiket)
            const labels = [];
            const step = Math.ceil(trendData.length / 10);
            
            for (let i = 0; i < trendData.length; i += step) {
                labels.push(trendData[i].date);
            }
            
            // Son gün mutlaka ekle
            if (labels[labels.length - 1] !== trendData[trendData.length - 1].date) {
                labels.push(trendData[trendData.length - 1].date);
            }
            
            return labels;
        }
    }
    
    // Trend grafiğini çiz - gelişmiş özellikler ile
    drawTrendChart(data, xLabels, yAxisMax, metrics) {
        const canvas = document.getElementById('trendChart');
        if (!canvas) return;
        
        const ctx = canvas.getContext('2d');
        const width = canvas.width;
        const height = canvas.height;
        
        // Canvas'ı temizle
        ctx.clearRect(0, 0, width, height);
        
        // Grid ve eksenleri çiz
        this.drawChartGrid(ctx, width, height, yAxisMax, xLabels);
        
        // Trend çizgisini çiz
        this.drawTrendLine(ctx, data, width, height, yAxisMax);
        
        // Veri noktalarını çiz
        this.drawDataPoints(ctx, data, width, height, yAxisMax, metrics);
        
        // Başlık ve açıklamaları ekle
        this.drawChartLabels(ctx, width, height, metrics);
        
        // Tooltip event listener'larını ekle
        this.addChartTooltips(canvas, data, metrics);
    }
    
    // Gelişmiş tooltip sistemi
    addChartTooltips(canvas, data, metrics) {
        // Önceki listener'ları temizle
        canvas.removeEventListener('mousemove', this.tooltipHandler);
        canvas.removeEventListener('mouseleave', this.hideTooltip);
        
        this.tooltipHandler = (e) => {
            const rect = canvas.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            
            // En yakın veri noktasını bul
            const point = this.findNearestPoint(x, y, data, canvas.width, canvas.height);
            if (point) {
                this.showTooltip(e.clientX, e.clientY, point, data, metrics);
            }
        };
        
        canvas.addEventListener('mousemove', this.tooltipHandler);
        canvas.addEventListener('mouseleave', this.hideTooltip);
    }
    
    // En yakın veri noktasını bul
    findNearestPoint(mouseX, mouseY, data, canvasWidth, canvasHeight) {
        const margin = 20; // Tıklama alanı
        const yAxisMax = Math.max(...data.map(d => d.count)) * 1.15;
        
        for (let i = 0; i < data.length; i++) {
            const x = (i / (data.length - 1)) * (canvasWidth - 80) + 40;
            const y = canvasHeight - 60 - (data[i].count / yAxisMax) * (canvasHeight - 120);
            
            if (Math.abs(mouseX - x) < margin && Math.abs(mouseY - y) < margin) {
                return { index: i, data: data[i], x, y };
            }
        }
        return null;
    }
    
    // Gelişmiş tooltip göster
    showTooltip(mouseX, mouseY, point, data, metrics) {
        // Önceki tooltip'i temizle
        this.hideTooltip();
        
        const tooltip = document.createElement('div');
        tooltip.className = 'chart-tooltip';
        tooltip.id = 'chart-tooltip';
        
        const currentValue = point.data.count;
        const previousValue = point.index > 0 ? data[point.index - 1].count : 0;
        const change = currentValue - previousValue;
        const changePercent = previousValue > 0 ? ((change / previousValue) * 100).toFixed(1) : 0;
        
        // Anomali tespiti
        const isAnomaly = Math.abs(change) > (Math.max(...data.map(d => d.count)) * 0.3);
        
        tooltip.innerHTML = `
            <div class="tooltip-header">
                <strong>${point.data.date}</strong>
                ${isAnomaly ? '<span class="anomaly-badge">⚠️</span>' : ''}
            </div>
            <div class="tooltip-content">
                <div class="tooltip-value">Kayıt: <strong>${currentValue}</strong></div>
                ${point.index > 0 ? `
                    <div class="tooltip-change ${change >= 0 ? 'positive' : 'negative'}">
                        ${change >= 0 ? '↗' : '↘'} ${Math.abs(change)} (${changePercent}%)
                    </div>
                ` : ''}
                ${isAnomaly ? '<div class="tooltip-anomaly">💡 Büyük değişim - import/temizlik işlemi olabilir</div>' : ''}
            </div>
        `;
        
        document.body.appendChild(tooltip);
        
        // Tooltip pozisyonunu ayarla
        const tooltipRect = tooltip.getBoundingClientRect();
        let left = mouseX + 10;
        let top = mouseY - tooltipRect.height - 10;
        
        // Ekran dışına taşmayı önle
        if (left + tooltipRect.width > window.innerWidth) {
            left = mouseX - tooltipRect.width - 10;
        }
        if (top < 0) {
            top = mouseY + 10;
        }
        
        tooltip.style.left = left + 'px';
        tooltip.style.top = top + 'px';
    }
    
    // Tooltip'i gizle
    hideTooltip() {
        const tooltip = document.getElementById('chart-tooltip');
        if (tooltip) {
            tooltip.remove();
        }
    }

    // Tabloyu güncelle - atomik veri ile
    updateTableAtomic(metrics) {
        console.log('[TLX Dashboard] Update table atomic with metrics:', metrics);
        
        // Filtre özetini güncelle
        this.updateFilterSummary();
        
        // Tablo başlığını sticky yap
        this.makeTableHeaderSticky();
        
        // Toplu işlem butonlarını ekle
        this.addBulkOperations();
        
        // Sütun filtrelerini ekle
        this.addColumnFilters();
        
        // Tablo verilerini güncelle - AYNI VERİ KAYNAĞI KULLAN
        this.updateTableDataAtomic(metrics);
        
        console.log('[TLX Dashboard] Table updated with atomic data');
    }
    
    // Tablo verilerini atomik olarak güncelle - AYNI VERİ KAYNAĞI
    updateTableDataAtomic(metrics) {
        console.log('[TLX Dashboard] Update table data atomic with metrics:', metrics);
        
        const tableBody = document.getElementById('table-body');
        const emptyMessage = document.getElementById('empty-message');
        
        if (!tableBody) {
            console.error('[TLX Dashboard] Table body not found!');
            return;
        }
        
        // Tabloyu temizle
        tableBody.innerHTML = '';
        
        // AYNI VERİ KAYNAĞI: metrics.totals.total_records ile this.records.length karşılaştır
        const totalRecords = metrics.totals.total_records;
        const actualRecords = this.records.length;
        
        console.log(`[TLX Dashboard] Data consistency check:`, {
            metricsTotal: totalRecords,
            actualRecords: actualRecords,
            difference: totalRecords - actualRecords,
            isConsistent: totalRecords === actualRecords
        });
        
        // Eğer tutarsızlık varsa, kayıtları yeniden yükle
        if (totalRecords !== actualRecords) {
            console.warn(`[TLX Dashboard] Data inconsistency detected! Metrics: ${totalRecords}, Actual: ${actualRecords}`);
            // Uyarı popup'ı kaldırıldı - sadece console'da log
            console.warn(`[TLX] Data inconsistency: Chart ${totalRecords}, Table ${actualRecords}`);
            
            // Kayıtları yeniden yükle
            this.loadRecords().then(() => {
                console.log('[TLX Dashboard] Records reloaded after inconsistency');
                this.renderTableData();
            });
            return;
        }
        
        // Tutarlılık sağlandı, tabloyu render et
        this.renderTableData();
        
        console.log('[TLX Dashboard] Table data updated atomically with consistent data');
    }
    
    // Tablo verilerini render et
    renderTableData() {
        const tableBody = document.getElementById('table-body');
        const emptyMessage = document.getElementById('empty-message');
        
        if (!tableBody) return;
        
        if (this.records.length === 0) {
            // Boş mesaj göster
            if (emptyMessage) {
                emptyMessage.style.display = 'table-row';
                tableBody.appendChild(emptyMessage);
            }
            return;
        }
        
        // Boş mesajı gizle
        if (emptyMessage) {
            emptyMessage.style.display = 'none';
        }
        
        // Filtrelenmiş kayıtları al
        this.filteredRecords = this.filterRecords();
        
        // Sayfalama hesapla
        const startIndex = (this.currentPage - 1) * this.recordsPerPage;
        const endIndex = startIndex + this.recordsPerPage;
        const pageRecords = this.filteredRecords.slice(startIndex, endIndex);
        
        console.log(`[TLX Dashboard] Rendering ${pageRecords.length} records (page ${this.currentPage}/${Math.ceil(this.filteredRecords.length / this.recordsPerPage)})`);
        
        // Kayıtları render et
        pageRecords.forEach((record, index) => {
            const row = this.createTableRow(record, startIndex + index);
            tableBody.appendChild(row);
        });
        
        // Sayfalama güncelle
        this.updatePagination();
        
        // Tablo durumunu log'la
        console.log(`[TLX Dashboard] Table rendered successfully:`, {
            totalRecords: this.records.length,
            filteredRecords: this.filteredRecords.length,
            pageRecords: pageRecords.length,
            currentPage: this.currentPage,
            totalPages: Math.ceil(this.filteredRecords.length / this.recordsPerPage)
        });
    }
    
    // Tablo başlığını sticky yap
    makeTableHeaderSticky() {
        const tableHeader = document.querySelector('.table-header');
        if (tableHeader) {
            tableHeader.style.position = 'sticky';
            tableHeader.style.top = '0';
            tableHeader.style.zIndex = '10';
            tableHeader.style.backgroundColor = '#ffffff';
            tableHeader.style.boxShadow = '0 2px 4px rgba(0,0,0,0.1)';
        }
        
        // Yeni tablo CSS'ini ekle
        this.addNewTableCSS();
    }
    
    // Yeni tablo CSS'ini ekle
    addNewTableCSS() {
        if (document.getElementById('new-table-css')) return;
        
        const style = document.createElement('style');
        style.id = 'new-table-css';
        style.textContent = `
            /* Yeni Tablo Tasarımı */
            .data-table {
                border-collapse: collapse;
                width: 100%;
                min-width: 980px;
                background: white;
                border-radius: 8px;
                overflow: hidden;
                box-shadow: 0 1px 3px rgba(0,0,0,0.1);
                table-layout: fixed;
            }
            
            .data-table thead th {
                background: #f8f9fa;
                padding: 16px 12px;
                text-align: left;
                font-size: 12px;
                font-weight: 600;
                color: #374151;
                border-bottom: 2px solid #e5e7eb;
                position: sticky;
                top: 0;
                z-index: 10;
            }
            
            .data-table tbody tr {
                height: 48px;
                border-bottom: 1px solid #f3f4f6;
                transition: all 0.2s ease;
            }
            
            .data-table tbody tr:nth-child(even) {
                background-color: #f9fafb;
            }
            
            .data-table tbody tr:hover {
                background-color: #f5f7fa;
                box-shadow: 0 2px 4px rgba(0,0,0,0.05);
            }
            
            /* Checkbox Cell */
            .checkbox-cell {
                width: 48px;
                text-align: center;
                padding: 0 8px;
            }
            
            .record-checkbox {
                width: 18px;
                height: 18px;
                cursor: pointer;
            }
            
            /* Date Cell */
            .date-cell {
                font-size: 14px;
                color: #374151;
                font-weight: 500;
                padding: 0 8px;
                width: 120px;
                min-width: 120px;
            }
            
            /* Host Cell */
            .host-cell {
                font-size: 14px;
                color: #374151;
                padding: 0 8px;
                width: 100px;
                min-width: 100px;
            }
            
            /* Mode Cell */
            .mode-cell {
                font-size: 14px;
                color: #6b7280;
                text-align: center;
                padding: 0 8px;
                width: 80px;
                min-width: 80px;
            }
            
            /* Selector Cell */
            .selector-cell {
                padding: 0 8px;
                width: 300px;
                min-width: 300px;
            }
            
            .selector-content {
                display: flex;
                align-items: center;
                cursor: pointer;
                position: relative;
            }
            
            .selector-content::before,
            .selector-content::after {
                display: none !important;
            }
            
            .selector-text {
                font-size: 14px;
                color: #374151;
                font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', monospace;
                background: #f3f4f6 !important;
                padding: 6px 10px;
                border-radius: 6px;
                border: 1px solid #e5e7eb;
                width: 100%;
                max-width: 280px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
                transition: all 0.2s ease;
                position: relative;
            }
            
            .selector-text::before,
            .selector-text::after {
                display: none !important;
            }
            
            .selector-text:hover {
                background: #e5e7eb;
                border-color: #9ca3af;
                cursor: pointer;
            }
            
            .selector-ellipsis {
                color: #9ca3af;
                margin-left: 4px;
            }
            
            /* Risk & Confidence Chips */
            .risk-confidence-cell {
                padding: 0 8px;
                display: flex;
                flex-direction: row;
                gap: 6px;
                align-items: center;
                flex-wrap: nowrap;
                width: 180px;
                min-width: 180px;
            }
            
            .risk-chip, .confidence-chip {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 4px 6px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 500;
                white-space: nowrap;
                height: 22px;
                min-width: 70px;
                max-width: 75px;
                justify-content: center;
            }
            
            .chip-icon {
                font-size: 12px;
            }
            
            .chip-label {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
                font-size: 10px;
                font-weight: 600;
            }
            
            /* MatchCount Cell */
            .match-count-cell {
                text-align: right;
                padding: 0 8px;
                width: 80px;
                min-width: 80px;
            }
            
            .match-count {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 4px;
                font-size: 15px;
                font-weight: 700;
                padding: 6px 10px;
                border-radius: 8px;
                background: #f3f4f6;
                border: 1px solid #e5e7eb;
                min-width: 32px;
                text-align: center;
            }
            
            .match-count.match-success {
                background: #d1fae5;
                color: #065f46;
                border-color: #a7f3d0;
            }
            
            .match-count.match-warning {
                background: #fef3c7;
                color: #92400e;
                border-color: #fde68a;
            }
            
            .match-count.match-error {
                background: #fee2e2;
                color: #991b1b;
                border-color: #fecaca;
            }
            
            .match-info-icon {
                font-size: 12px;
                color: #6b7280;
                cursor: help;
            }
            
            /* Actions Cell */
            .actions-cell {
                padding: 0 8px;
                width: 160px;
                min-width: 160px;
            }
            
            .action-buttons {
                display: flex;
                gap: 8px;
                align-items: center;
                justify-content: flex-start;
                height: 100%;
            }
            
            .btn {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 8px 14px;
                border: none;
                border-radius: 6px;
                font-size: 13px;
                font-weight: 500;
                cursor: pointer;
                transition: all 0.2s ease;
                height: 36px;
                text-decoration: none;
                white-space: nowrap;
            }
            
            .btn-primary {
                background: #007bff;
                color: white;
            }
            
            .btn-primary:hover {
                background: #0056b3;
                transform: translateY(-1px);
            }
            
            .btn-outline {
                background: transparent;
                color: #6b7280;
                border: 1px solid #d1d5db;
            }
            
            .btn-outline:hover {
                background: #f9fafb;
                border-color: #9ca3af;
                color: #374151;
            }
            
            .btn-minimal {
                background: transparent;
                color: #6b7280;
                border: none;
                padding: 6px;
                width: 32px;
                height: 32px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                border-radius: 6px;
                transition: all 0.2s ease;
            }
            
            .btn-minimal:hover {
                background: #f3f4f6;
                color: #374151;
                transform: none;
            }
            
            .btn-sm {
                padding: 6px 12px;
                font-size: 12px;
                height: 32px;
            }
            
            .btn-icon {
                font-size: 12px;
            }
            
            .btn.copied {
                background: #28a745 !important;
                color: white !important;
            }
            
            /* Toplu İşlemler */
            .bulk-operations {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 12px 16px;
                background: #f8f9fa;
                border: 1px solid #e5e7eb;
                border-radius: 6px;
                margin: 16px 0;
                box-shadow: 0 1px 2px rgba(0,0,0,0.05);
            }
            
            .bulk-info {
                font-size: 14px;
                font-weight: 500;
                color: #374151;
            }
            
            .bulk-actions {
                display: flex;
                gap: 8px;
            }
            
            /* Responsive */
            @media (max-width: 768px) {
                .data-table {
                    font-size: 12px;
                }
                
                .btn-sm {
                    padding: 4px 8px;
                    font-size: 11px;
                }
                
                .risk-chip, .confidence-chip {
                    font-size: 11px;
                    padding: 4px 8px;
                }
                
                .bulk-operations {
                    flex-direction: column;
                    gap: 12px;
                    align-items: stretch;
                }
            }
        `;
        
        document.head.appendChild(style);
        console.log('[TLX Dashboard] New table CSS added');
    }
    
    // Kopyalama onay popup CSS'ini ekle
    addCopyConfirmationCSS() {
        if (document.getElementById('copy-confirmation-css')) return;
        
        const style = document.createElement('style');
        style.id = 'copy-confirmation-css';
        style.textContent = `
            /* Kopyalama Onay Popup'ı */
            .copy-confirmation-popup {
                position: fixed;
                z-index: 1000;
                animation: popup-slide-in 0.3s ease-out;
            }
            
            .popup-content {
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 16px 20px;
                background: #f0fdf4;
                border: 3px solid #bbf7d0;
                border-radius: 12px;
                box-shadow: 0 10px 25px rgba(0, 0, 0, 0.15);
                min-width: 280px;
                max-width: 320px;
                position: relative;
            }
            
            .popup-content::before {
                content: '';
                position: absolute;
                bottom: -8px;
                left: 50%;
                transform: translateX(-50%);
                width: 0;
                height: 0;
                border-left: 8px solid transparent;
                border-right: 8px solid transparent;
                border-top: 8px solid #bbf7d0;
            }
            
            .popup-content::after {
                content: '';
                position: absolute;
                bottom: -5px;
                left: 50%;
                transform: translateX(-50%);
                width: 0;
                height: 0;
                border-left: 5px solid transparent;
                border-right: 5px solid transparent;
                border-top: 5px solid #f0fdf4;
            }
            
            .popup-icon {
                font-size: 20px;
                color: #28a745;
                flex-shrink: 0;
            }
            
            .popup-text {
                font-size: 16px;
                font-weight: 600;
                color: #374151;
                flex-grow: 1;
            }
            
            .popup-close {
                background: none;
                border: none;
                font-size: 20px;
                color: #9ca3af;
                cursor: pointer;
                padding: 4px;
                border-radius: 4px;
                transition: all 0.2s ease;
                flex-shrink: 0;
            }
            
            .popup-close:hover {
                background: #f3f4f6;
                color: #6b7280;
            }
            
            /* Popup Animasyonu */
            @keyframes popup-slide-in {
                from {
                    opacity: 0;
                    transform: translateY(10px) scale(0.95);
                }
                to {
                    opacity: 1;
                    transform: translateY(0) scale(1);
                }
            }
            
            /* Pastel Grid Çerçeve Varyasyonları */
            .copy-confirmation-popup .popup-content {
                border-color: #bbf7d0; /* Varsayılan pastel yeşil */
                background: #f0fdf4;
            }
            
            .copy-confirmation-popup .popup-content::before {
                border-top-color: #bbf7d0;
            }
            
            .copy-confirmation-popup .popup-content::after {
                border-top-color: #f0fdf4;
            }
            
            /* Alternatif pastel renkler */
            .copy-confirmation-popup.variant-1 .popup-content {
                border-color: #dbeafe; /* Pastel mavi */
            }
            
            .copy-confirmation-popup.variant-1 .popup-content::before {
                border-top-color: #dbeafe;
            }
            
            .copy-confirmation-popup.variant-2 .popup-content {
                border-color: #f3e8ff; /* Pastel mor */
            }
            
            .copy-confirmation-popup.variant-2 .popup-content::before {
                border-top-color: #f3e8ff;
            }
            
            .copy-confirmation-popup.variant-3 .popup-content {
                border-color: #ecfdf5; /* Pastel yeşil */
            }
            
            .copy-confirmation-popup.variant-3 .popup-content::before {
                border-top-color: #ecfdf5;
            }
            
            /* Responsive */
            @media (max-width: 768px) {
                .popup-content {
                    padding: 14px 16px;
                    min-width: 250px;
                    max-width: 280px;
                }
                
                .popup-text {
                    font-size: 14px;
                }
                
                .popup-icon {
                    font-size: 18px;
                }
            }
            
            /* Tablo Container Scroll */
            .table-section {
                overflow-x: auto;
                border-radius: 8px;
                box-shadow: 0 1px 3px rgba(0,0,0,0.1);
            }
            
            .table-section::-webkit-scrollbar {
                height: 8px;
            }
            
            .table-section::-webkit-scrollbar-track {
                background: #f1f1f1;
                border-radius: 4px;
            }
            
            .table-section::-webkit-scrollbar-thumb {
                background: #c1c1c1;
                border-radius: 4px;
            }
            
            .table-section::-webkit-scrollbar-thumb:hover {
                background: #a8a8a8;
            }
        `;
        
        document.head.appendChild(style);
        console.log('[TLX Dashboard] Copy confirmation CSS added');
    }
    
    // Toplu işlem butonlarını ekle
    addBulkOperations() {
        const bulkContainer = document.getElementById('bulk-operations');
        if (!bulkContainer) return;
        
        bulkContainer.innerHTML = `
            <div class="bulk-info">
                <span id="selected-count">0 kayıt seçildi</span>
            </div>
            <div class="bulk-actions">
                <button class="btn btn-secondary btn-sm" id="bulk-copy" disabled>
                    📋 Toplu Kopyala
                </button>
                <button class="btn btn-danger btn-sm" id="bulk-delete" disabled>
                    🗑️ Toplu Sil
                </button>
            </div>
        `;
        
        // Event listener'ları ekle
        this.setupBulkOperations();
    }
    
    // Toplu işlem event listener'ları
    setupBulkOperations() {
        const bulkCopy = document.getElementById('bulk-copy');
        const bulkDelete = document.getElementById('bulk-delete');
        
        if (bulkCopy) {
            bulkCopy.addEventListener('click', () => this.executeBulkCopy());
        }
        
        if (bulkDelete) {
            bulkDelete.addEventListener('click', () => this.executeBulkDelete());
        }
        
        // Checkbox event listener'ları
        this.setupTableCheckboxes();
    }
    
    // Test verilerini yenile butonunu ayarla
    setupTestDataRefreshButton() {
        const refreshButton = document.getElementById('refresh-test-data');
        if (refreshButton) {
            refreshButton.addEventListener('click', () => {
                console.log('[TLX Dashboard] Test data refresh button clicked');
                this.refreshTestData();
            });
        }
    }
    
    // Test verilerini yenile
    async refreshTestData() {
        try {
            console.log('[TLX Dashboard] Refreshing test data...');
            
            // Eski verileri temizle
            this.records = [];
            
            // Yeni test verilerini yükle
            this.addTestData();
            
            // Dashboard'ı güncelle
            await this.updateDashboardAtomic();
            
            console.log('[TLX Dashboard] Test data refreshed successfully');
        } catch (error) {
            console.error('[TLX Dashboard] Test data refresh failed:', error);
        }
    }
    
    // Tablo checkbox'larını ayarla
    setupTableCheckboxes() {
        const checkboxes = document.querySelectorAll('.record-checkbox');
        const selectAllCheckbox = document.getElementById('select-all');
        
        checkboxes.forEach(checkbox => {
            checkbox.addEventListener('change', () => this.updateBulkOperations());
        });
        
        if (selectAllCheckbox) {
            selectAllCheckbox.addEventListener('change', () => this.toggleSelectAll());
        }
    }
    
    // Toplu işlem durumunu güncelle
    updateBulkOperations() {
        const selectedCheckboxes = document.querySelectorAll('.record-checkbox:checked');
        const selectedCount = selectedCheckboxes.length;
        const selectedCountSpan = document.getElementById('selected-count');
        const bulkCopy = document.getElementById('bulk-copy');
        const bulkDelete = document.getElementById('bulk-delete');
        const bulkOperations = document.getElementById('bulk-operations');
        
        if (selectedCountSpan) {
            selectedCountSpan.textContent = `${selectedCount} kayıt seçildi`;
        }
        
        if (bulkCopy) {
            bulkCopy.disabled = selectedCount === 0;
        }
        
        if (bulkDelete) {
            bulkDelete.disabled = selectedCount === 0;
        }
        
        // Toplu işlemler panelini göster/gizle
        if (bulkOperations) {
            bulkOperations.style.display = selectedCount > 0 ? 'flex' : 'none';
        }
    }
    
    // Tümünü seç/kaldır
    toggleSelectAll() {
        const selectAllCheckbox = document.getElementById('select-all');
        const checkboxes = document.querySelectorAll('.record-checkbox');
        
        checkboxes.forEach(checkbox => {
            checkbox.checked = selectAllCheckbox.checked;
        });
        
        this.updateBulkOperations();
    }
    
    // Toplu kopyala
    executeBulkCopy() {
        const selectedCheckboxes = document.querySelectorAll('.record-checkbox:checked');
        const selectors = Array.from(selectedCheckboxes).map(cb => cb.value);
        
        if (selectors.length === 0) return;
        
        const text = selectors.join('\n');
        this.fallbackCopy(text);
        
        // CRITICAL: Toast yerine yeşil popup göster
        this.showCopyConfirmation(text);
    }
    
    // Toplu sil
    async executeBulkDelete() {
        const selectedCheckboxes = document.querySelectorAll('.record-checkbox:checked');
        const selectedCount = selectedCheckboxes.length;
        
        if (selectedCount === 0) return;
        
        // Onay diyaloğu
        const confirmed = confirm(`⚠️ ${selectedCount} kayıt silinecek. Bu işlem geri alınamaz!\n\nDevam etmek istiyor musunuz?`);
        
        if (!confirmed) return;
        
        try {
            // Seçili kayıtları sil
            const selectedIds = Array.from(selectedCheckboxes).map(cb => cb.value);
            await this.deleteRecordsByIds(selectedIds);
            
            // Checkbox'ları temizle
            selectedCheckboxes.forEach(cb => cb.checked = false);
            this.updateBulkOperations();
            
            this.showToast(`✅ ${selectedCount} kayıt başarıyla silindi`, 'success');
            
            // Dashboard'ı güncelle
            await this.updateDashboardAtomic();
            
        } catch (error) {
            console.error('[TLX Dashboard] Bulk delete error:', error);
            this.showToast(`❌ Toplu silme hatası: ${error.message}`, 'error');
        }
    }
    
    // ID'ye göre kayıt sil
    async deleteRecordsByIds(ids) {
        // Bu fonksiyon mevcut deleteSelectedRecordsDirect ile entegre edilecek
        // Şimdilik basit implementasyon
        ids.forEach(id => {
            const index = this.records.findIndex(r => r.selector === id);
            if (index > -1) {
                this.records.splice(index, 1);
            }
        });
        
        await this.saveRecords();
    }
    
    // Sütun filtrelerini ekle
    addColumnFilters() {
        const filterContainer = document.getElementById('column-filters');
        if (!filterContainer) return;
        
        filterContainer.innerHTML = `
            <div class="filter-chips">
                <div class="filter-chip" data-filter="date">
                    <span class="chip-label">📅 Tarih</span>
                    <button class="chip-remove" onclick="this.parentElement.remove()">×</button>
                </div>
                <div class="filter-chip" data-filter="host">
                    <span class="chip-label">🌐 Site/Host</span>
                    <button class="chip-remove" onclick="this.parentElement.remove()">×</button>
                </div>
                <div class="filter-chip" data-filter="risk">
                    <span class="chip-label">⚠️ Risk</span>
                    <button class="chip-remove" onclick="this.parentElement.remove()">×</button>
                </div>
            </div>
            <div class="filter-actions">
                <button class="btn btn-outline btn-sm" id="clear-filters">
                    🧹 Filtreleri Temizle
                </button>
            </div>
        `;
        
        // Filtre temizleme event listener'ı
        const clearFilters = document.getElementById('clear-filters');
        if (clearFilters) {
            clearFilters.addEventListener('click', () => this.clearAllFilters());
        }
    }
    
    // Tüm filtreleri temizle
    clearAllFilters() {
        // Filtre chip'lerini temizle
        const filterChips = document.querySelectorAll('.filter-chip');
        filterChips.forEach(chip => chip.remove());
        
        // Tablo filtrelerini sıfırla
        this.currentFilters = {};
        
        // Tabloyu yenile
        this.updateTableData();
        
                    // Popup mesajı kaldırıldı - sadece console'da log
            console.log('[TLX] All filters cleared');
    }
    
    // Filtre özetini güncelle
    updateFilterSummary() {
        const filterSummary = document.getElementById('filter-summary');
        if (!filterSummary) return;
        
        const activeFilters = Object.keys(this.currentFilters).length;
        
        if (activeFilters > 0) {
            filterSummary.innerHTML = `
                <div class="filter-summary-content">
                    <span class="filter-icon">🔍</span>
                    <span class="filter-text">${activeFilters} aktif filtre</span>
                    <button class="filter-clear-btn" onclick="this.clearAllFilters()">Temizle</button>
                </div>
            `;
            filterSummary.style.display = 'block';
        } else {
            filterSummary.style.display = 'none';
        }
    }
}

// Test için basit bir kayıt ekleme fonksiyonu
let tlxRecords;

// DOM yüklendiğinde başlat
document.addEventListener('DOMContentLoaded', () => {
    tlxRecords = new TlxRecordSystem();
    
    setTimeout(() => {
        if (tlxRecords.records.length === 0) {
            console.log('[TLX] Test kayıtları ekleniyor...');
            
            // Test verisi oluştur
            const testRecords = tlxRecords.getTestRecords();
            
            // Her kaydı ekle
            testRecords.forEach(record => {
                tlxRecords.addOptimisticRecord(record);
            });
            
            // Test popup'ı kaldırıldı - sadece console'da log
            console.log(`[TLX] ${testRecords.length} test records added`);
            
            console.log('[TLX] Test kayıtları eklendi (optimistic):', testRecords.length);
        }
    }, 2000);

    setTimeout(() => {
        console.log('[TLX] Testing background service worker...');
        
        chrome.runtime.sendMessage({
            type: 'TLX_RECORD_ADD',
            record: {
                id: 'test-bg-' + Date.now(),
                ts: new Date().toISOString(),
                host: 'test.com',
                url: 'https://test.com',
                mode: 'test',
                strategy: 'test',
                selector: 'button[data-testid="test-bg"]',
                matches: 1,
                score: 0.9,
                confidence: 'strong',
                risk: 'low',
                tag: 'button',
                text: 'Test Background',
                version: '3.9.0'
            }
        }).then(response => {
            console.log('[TLX] Background response:', response);
            if (response && response.success) {
                // Test popup'ı kaldırıldı - sadece console'da log
            console.log('[TLX] Background service is running');
            } else {
                // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Background service error');
            }
        }).catch(err => {
            console.error('[TLX] Background error:', err);
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Background service not found');
        });
    }, 3000);

    setTimeout(() => {
        console.log('[TLX] Testing Chart.js...');
        
        if (typeof Chart !== 'undefined') {
            console.log('[TLX] Chart.js loaded successfully:', Chart.version);
            // Test popup'ı kaldırıldı - sadece console'da log
            console.log('[TLX] Chart.js loaded successfully');
        } else {
            console.error('[TLX] Chart.js not loaded!');
            // Hata popup'ı kaldırıldı - sadece console'da log
            console.error('[TLX] Chart.js not loaded');
        }
    }, 1000);
    

});
