// Earth Engine initialization and main app logic

// Global state
let eeInitialized = false;
let mapLeft, mapRight, splitControl;
let currentRegion = null;
let computedData = {
    currentMean: null,
    baselineMean: null,
    pctChange: null,
    absChange: null,
    changeNodes: null,
    timePeriod: '1y',
    baselineDate: null,
    mostRecentEnd: null,
    rollingMonths: 12
};

// UI Elements
const statusEl = document.getElementById('status');
const authBtn = document.getElementById('auth-button');
const analyzeBtn = document.getElementById('analyze-btn');
const periodSelect = document.getElementById('period-select');
const viewSelect = document.getElementById('view-select');
const thresholdSlider = document.getElementById('threshold-slider');
const thresholdValue = document.getElementById('threshold-value');
const opacitySlider = document.getElementById('opacity-slider');
const opacityValue = document.getElementById('opacity-value');
const advancedToggle = document.getElementById('advanced-toggle');
const advancedPanel = document.getElementById('advanced-panel');
const customDateToggle = document.getElementById('custom-date-toggle');
const customDatePanel = document.getElementById('custom-date-panel');
const customYear = document.getElementById('custom-year');
const customMonth = document.getElementById('custom-month');
const presetSelect = document.getElementById('preset-select');
const detectNodesBtn = document.getElementById('detect-nodes-btn');
const exportBtn = document.getElementById('export-btn');
const resultsPanel = document.getElementById('results-panel');
const resultsContent = document.getElementById('results-content');
const guideToggle = document.getElementById('guide-toggle');
const guideContent = document.getElementById('guide-content');
const loadingOverlay = document.getElementById('loading-overlay');
const chartPopup = document.getElementById('chart-popup');
const closeChart = document.getElementById('close-chart');
let timeChart;

// Populate year dropdown (2012 to current year)
const currentYear = new Date().getFullYear();
for (let y = currentYear; y >= 2012; y--) {
    const option = document.createElement('option');
    option.value = y;
    option.textContent = y;
    customYear.appendChild(option);
}
customYear.value = '2020';

// Preset locations with coordinates and zoom
const presets = {
    gaza: { lon: 34.44, lat: 31.42, zoom: 10, period: '5y' },
    mariupol: { lon: 37.55, lat: 47.10, zoom: 11, period: '1y' },
    kharkiv: { lon: 36.25, lat: 49.99, zoom: 10, period: '1y' },
    lahaina: { lon: -156.68, lat: 20.88, zoom: 13, period: '1y' },
    egypt: { lon: 31.75, lat: 30.02, zoom: 11, period: '5y' },
    addis: { lon: 38.75, lat: 9.01, zoom: 10, period: '10y' },
    luttelgeest: { lon: 5.83, lat: 52.63, zoom: 12, period: '10y' }
};

// VIIRS collection
const VIIRS_IC = ee.ImageCollection('NOAA/VIIRS/DNB/MONTHLY_V1/VCMCFG').select('avg_rad');

// Visualization palettes
const viirsVis = { min: 0, max: 60, palette: ['000004','1b0c41','4a0c6b','781c6d','a52c60','cf4446','ed6925','fb9b06','f7d13d','fcffa4'] };
const changeVis = { min: -100, max: 100, palette: ['8c510a','bf812d','dfc27d','f6e8c3','f5f5f5','c7eae5','80cdc1','35978f','01665e'] };

// Initialize Earth Engine
function initEE() {
    // Use the EE client library to authenticate
    ee.data.authenticateViaOAuth(
        'YOUR_CLIENT_ID', // Replace with your actual OAuth client ID
        () => {
            ee.initialize(null, null, () => {
                eeInitialized = true;
                statusEl.innerHTML = '<i class="fas fa-check-circle"></i> Ready – Zoom to area and click ANALYZE';
                analyzeBtn.disabled = false;
                authBtn.style.display = 'none';
                // Auto-load Gaza as example
                setTimeout(() => {
                    const gazaPreset = presets.gaza;
                    mapLeft.setView([gazaPreset.lat, gazaPreset.lon], gazaPreset.zoom);
                    periodSelect.value = gazaPreset.period;
                    statusEl.innerHTML = '<i class="fas fa-spinner fa-pulse"></i> Loading Gaza preview...';
                    runAnalysis();
                }, 1000);
            }, (error) => {
                statusEl.innerHTML = '<i class="fas fa-exclamation-triangle"></i> EE init failed: ' + error.message;
            });
        },
        (error) => {
            statusEl.innerHTML = '<i class="fas fa-exclamation-triangle"></i> Auth failed: ' + error.message;
            authBtn.style.display = 'block';
        },
        null, // No scopes needed for read-only
        'DarkLightViewer' // App name
    );
}

// Initialize maps
function initMaps() {
    mapLeft = L.map('left-map', { zoomControl: false }).setView([31.42, 34.44], 10);
    mapRight = L.map('right-map', { zoomControl: false }).setView([31.42, 34.44], 10);
    
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(mapLeft);
    
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(mapRight);
    
    // Synchronize maps
    mapLeft.on('move', () => {
        mapRight.setView(mapLeft.getCenter(), mapLeft.getZoom(), { animate: false });
    });
    mapRight.on('move', () => {
        mapLeft.setView(mapRight.getCenter(), mapRight.getZoom(), { animate: false });
    });
    
    // Split handle logic
    const handle = document.getElementById('split-handle');
    let dragging = false;
    handle.addEventListener('mousedown', (e) => { dragging = true; });
    document.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const container = document.querySelector('.map-container');
        const rect = container.getBoundingClientRect();
        let x = e.clientX - rect.left;
        x = Math.max(100, Math.min(rect.width - 100, x));
        const leftPercent = (x / rect.width) * 100;
        document.getElementById('left-map').style.width = leftPercent + '%';
        document.getElementById('right-map').style.width = (100 - leftPercent) + '%';
        handle.style.left = leftPercent + '%';
        mapLeft.invalidateSize();
        mapRight.invalidateSize();
    });
    document.addEventListener('mouseup', () => { dragging = false; });
}

// Helper: get bounding box from map as EE Geometry
function getMapBounds(map) {
    const bounds = map.getBounds();
    const west = bounds.getWest();
    const south = bounds.getSouth();
    const east = bounds.getEast();
    const north = bounds.getNorth();
    return ee.Geometry.Rectangle([west, south, east, north]);
}

// Rolling mean function
function rollingMean(endDate, months) {
    const end = ee.Date(endDate);
    const start = end.advance(-months, 'month');
    return VIIRS_IC.filterDate(start, end).mean().rename('mean_rad');
}

// Clear right map layers except base
function clearRightMap() {
    mapRight.eachLayer((layer) => {
        if (layer !== mapRight._baseLayers) mapRight.removeLayer(layer);
    });
}

// Update view based on selected mode
function updateView(mode) {
    if (!computedData.currentMean) return;
    clearRightMap();
    const opacity = parseFloat(opacitySlider.value);
    
    // Draw AOI outline
    if (currentRegion) {
        const outline = ee.FeatureCollection([ee.Feature(currentRegion)]).style({ color: 'yellow', fillColor: '00000000' });
        mapRight.addLayer(ee.Image().paint(outline, 0, 2), {}, 'AOI');
    }
    
    switch(mode) {
        case 'pct':
            if (computedData.pctChange) {
                mapRight.addLayer(computedData.pctChange.clip(currentRegion), changeVis, 'Percentage Change', { opacity });
            }
            break;
        case 'abs':
            if (computedData.absChange) {
                mapRight.addLayer(computedData.absChange.clip(currentRegion), { min: -20, max: 20, palette: changeVis.palette }, 'Absolute Change', { opacity });
            }
            break;
        case 'nodes':
            if (computedData.changeNodes) showNodes();
            else statusEl.innerHTML = '<i class="fas fa-info-circle"></i> Click "Detect Change Nodes" first';
            break;
        case 'current':
            mapRight.addLayer(computedData.currentMean.clip(currentRegion), viirsVis, 'Current Lights', { opacity });
            break;
        case 'baseline':
            mapRight.addLayer(computedData.baselineMean.clip(currentRegion), viirsVis, 'Baseline Lights', { opacity });
            break;
        case 'rgb':
            showRGBComposite();
            break;
    }
}

// Show RGB composite (past, mid, current)
function showRGBComposite() {
    if (!computedData.currentMean || !computedData.baselineMean) return;
    // If custom date, just two-band
    if (computedData.timePeriod === 'custom') {
        const twoBand = computedData.baselineMean.addBands(computedData.currentMean);
        mapRight.addLayer(twoBand, { min: 0, max: 40 }, 'R:Baseline, G/B:Current', { opacity: parseFloat(opacitySlider.value) });
        return;
    }
    // Compute midpoint
    const cfg = getPeriodConfig(computedData.timePeriod);
    const midOffset = Math.round(cfg.offsetMonths / 2);
    const midEnd = computedData.mostRecentEnd.advance(-midOffset, 'month');
    const midMean = rollingMean(midEnd, cfg.rollingMonths).clip(currentRegion);
    const composite = computedData.baselineMean.addBands(midMean).addBands(computedData.currentMean);
    mapRight.addLayer(composite, { min: 0, max: 40 }, 'RGB (R:Past, G:Mid, B:Current)', { opacity: parseFloat(opacitySlider.value) });
}

// Period configuration
function getPeriodConfig(period) {
    const map = {
        '1m': { rollingMonths: 3, offsetMonths: 1 },
        '1y': { rollingMonths: 12, offsetMonths: 12 },
        '5y': { rollingMonths: 12, offsetMonths: 60 },
        '10y': { rollingMonths: 12, offsetMonths: 120 }
    };
    return map[period] || map['1y'];
}

// Main analysis function
function runAnalysis(customBaselineDate = null) {
    loadingOverlay.classList.remove('hidden');
    statusEl.innerHTML = '<i class="fas fa-spinner fa-pulse"></i> Loading VIIRS data...';
    
    const period = periodSelect.value;
    const region = getMapBounds(mapLeft);
    currentRegion = region;
    
    // Find most recent image
    const mostRecentImg = VIIRS_IC.sort('system:time_start', false).first();
    const mostRecentEnd = ee.Date(mostRecentImg.get('system:time_start')).advance(1, 'month');
    
    let baselineEnd, rollingMonths;
    if (customBaselineDate) {
        rollingMonths = 12;
        baselineEnd = ee.Date(customBaselineDate).advance(6, 'month');
        computedData.timePeriod = 'custom';
    } else {
        const cfg = getPeriodConfig(period);
        rollingMonths = cfg.rollingMonths;
        baselineEnd = mostRecentEnd.advance(-cfg.offsetMonths, 'month');
        computedData.timePeriod = period;
    }
    
    computedData.mostRecentEnd = mostRecentEnd;
    computedData.rollingMonths = rollingMonths;
    
    const currentMean = rollingMean(mostRecentEnd, rollingMonths).clip(region);
    const baselineMean = rollingMean(baselineEnd, rollingMonths).clip(region);
    
    computedData.currentMean = currentMean;
    computedData.baselineMean = baselineMean;
    
    const absChange = currentMean.subtract(baselineMean).rename('abs_change');
    computedData.absChange = absChange;
    
    const safeBaseline = baselineMean.max(0.5);
    const pctChange = currentMean.subtract(baselineMean).divide(safeBaseline).multiply(100).rename('pct_change');
    computedData.pctChange = pctChange;
    
    // Reset nodes
    computedData.changeNodes = null;
    detectNodesBtn.disabled = false;
    exportBtn.disabled = true;
    
    // Evaluate and display
    pctChange.reduceRegion({
        reducer: ee.Reducer.mean().combine(ee.Reducer.stdDev(), null, true).combine(ee.Reducer.percentile([10,50,90]), null, true),
        geometry: region,
        scale: 500,
        maxPixels: 1e9
    }).evaluate((result) => {
        loadingOverlay.classList.add('hidden');
        if (!result) {
            statusEl.innerHTML = '<i class="fas fa-check-circle"></i> Analysis complete. Drag slider to compare.';
        } else {
            const mean = result.pct_change_mean || 0;
            const p10 = result.pct_change_p10 || 0;
            const p90 = result.pct_change_p90 || 0;
            statusEl.innerHTML = `<i class="fas fa-check-circle"></i> Mean Δ: ${mean.toFixed(1)}% | Range: ${p10.toFixed(1)}% to ${p90.toFixed(1)}%`;
        }
        updateView(viewSelect.value);
    });
}

// Detect change nodes
function detectNodes() {
    if (!computedData.pctChange) return;
    loadingOverlay.classList.remove('hidden');
    statusEl.innerHTML = '<i class="fas fa-spinner fa-pulse"></i> Detecting change areas...';
    
    const threshold = parseInt(thresholdSlider.value);
    const decreaseMask = computedData.pctChange.lt(-threshold).and(computedData.baselineMean.gt(1));
    const increaseMask = computedData.pctChange.gt(threshold).and(computedData.currentMean.gt(1));
    const changeMask = decreaseMask.or(increaseMask).selfMask();
    
    const connected = changeMask.connectedPixelCount(256, true);
    const significant = changeMask.updateMask(connected.gte(5));
    const objects = significant.connectedComponents(ee.Kernel.plus(1), 256);
    
    const vectors = objects.select('labels').reduceToVectors({
        geometry: currentRegion,
        scale: 500,
        maxPixels: 1e9,
        geometryType: 'centroid',
        eightConnected: true,
        labelProperty: 'cluster_id'
    });
    
    const pct = computedData.pctChange;
    const baseline = computedData.baselineMean;
    const current = computedData.currentMean;
    
    const nodesWithStats = vectors.map((f) => {
        const centroid = f.geometry();
        const buffer = centroid.buffer(2000);
        const stats = pct.reduceRegion({ reducer: ee.Reducer.mean().combine(ee.Reducer.count()), geometry: buffer, scale: 500, maxPixels: 1e6 });
        const meanChange = ee.Number(stats.get('pct_change_mean'));
        const pixCount = ee.Number(stats.get('pct_change_count'));
        const areaKm2 = pixCount.multiply(0.25);
        const severity = ee.Algorithms.If(meanChange.lt(-70), 'severe',
                          ee.Algorithms.If(meanChange.lt(-50), 'high',
                          ee.Algorithms.If(meanChange.lt(-threshold), 'moderate',
                          ee.Algorithms.If(meanChange.gt(threshold), 'growth', 'low'))));
        return f.set({ mean_change_pct: meanChange, pixel_count: pixCount, area_km2: areaKm2, severity });
    });
    
    computedData.changeNodes = nodesWithStats;
    nodesWithStats.size().evaluate((count) => {
        loadingOverlay.classList.add('hidden');
        statusEl.innerHTML = `<i class="fas fa-check-circle"></i> Detected ${count} change areas`;
        resultsContent.innerHTML = `<p><strong>${count}</strong> areas<br>Threshold: ${threshold}%</p>`;
        resultsPanel.classList.remove('hidden');
        exportBtn.disabled = false;
        showNodes();
    });
}

// Show nodes on right map
function showNodes() {
    clearRightMap();
    const nodes = computedData.changeNodes;
    const opacity = parseFloat(opacitySlider.value);
    
    // Background: current lights dimmed
    mapRight.addLayer(computedData.currentMean.clip(currentRegion), viirsVis, 'Background', { opacity: 0.3 });
    
    // Severity styles
    const styles = {
        severe: { color: '#ff0000', radius: 7 },
        high: { color: '#ff6600', radius: 6 },
        moderate: { color: '#ffcc00', radius: 5 },
        growth: { color: '#00cc66', radius: 6 },
        low: { color: '#66ccff', radius: 4 }
    };
    
    Object.keys(styles).forEach((sev) => {
        const filtered = nodes.filter(ee.Filter.eq('severity', sev));
        const style = styles[sev];
        mapRight.addLayer(filtered, {
            pointRadius: style.radius,
            color: style.color,
            fillColor: style.color,
            fillOpacity: 0.8
        }, `Nodes: ${sev}`);
    });
}

// Export GeoJSON
function exportNodes() {
    if (!computedData.changeNodes) return;
    loadingOverlay.classList.remove('hidden');
    const exportCollection = computedData.changeNodes.map((f) => {
        return ee.Feature(f.geometry(), {
            mean_change_pct: f.get('mean_change_pct'),
            pixel_count: f.get('pixel_count'),
            area_km2: f.get('area_km2'),
            severity: f.get('severity')
        });
    });
    exportCollection.getDownloadURL('GeoJSON', null, 'DarkLightViewer_ChangeNodes', (url, error) => {
        loadingOverlay.classList.add('hidden');
        if (error) {
            statusEl.innerHTML = '<i class="fas fa-exclamation-triangle"></i> Export failed';
            return;
        }
        const a = document.createElement('a');
        a.href = url;
        a.download = 'DarkLightViewer_ChangeNodes.geojson';
        a.click();
        statusEl.innerHTML = '<i class="fas fa-check-circle"></i> Download started';
    });
}

// Map click: show time series
function onMapClick(e) {
    if (!computedData.currentMean) {
        statusEl.innerHTML = '<i class="fas fa-info-circle"></i> Run analysis first, then click map.';
        return;
    }
    const lat = e.latlng.lat;
    const lng = e.latlng.lng;
    const point = ee.Geometry.Point([lng, lat]);
    
    const currentVal = computedData.currentMean.reduceRegion({ reducer: ee.Reducer.first(), geometry: point, scale: 500 });
    const baselineVal = computedData.baselineMean.reduceRegion({ reducer: ee.Reducer.first(), geometry: point, scale: 500 });
    const pctVal = computedData.pctChange.reduceRegion({ reducer: ee.Reducer.first(), geometry: point, scale: 500 });
    
    ee.Dictionary({ current: currentVal.get('mean_rad'), baseline: baselineVal.get('mean_rad'), pct: pctVal.get('pct_change') })
      .evaluate((vals) => {
          const cur = vals.current !== null ? Number(vals.current).toFixed(2) : 'N/A';
          const base = vals.baseline !== null ? Number(vals.baseline).toFixed(2) : 'N/A';
          const pct = vals.pct !== null ? Number(vals.pct).toFixed(1) + '%' : 'N/A';
          statusEl.innerHTML = `<i class="fas fa-map-marker-alt"></i> ${lat.toFixed(4)}, ${lng.toFixed(4)} | Current: ${cur} | Baseline: ${base} | Δ: ${pct}`;
      });
    
    // Show chart
    const buffer = point.buffer(1000);
    const chartData = ee.Chart.image.series({
        imageCollection: VIIRS_IC,
        region: buffer,
        reducer: ee.Reducer.mean(),
        scale: 500,
        xProperty: 'system:time_start'
    }).getDataTable();
    
    chartData.evaluate((table) => {
        if (!table) return;
        const labels = table.rows.map(row => new Date(row[0]).toLocaleDateString('en-US', { year: 'numeric', month: 'short' }));
        const values = table.rows.map(row => row[1]);
        if (timeChart) timeChart.destroy();
        timeChart = new Chart(document.getElementById('timeChart'), {
            type: 'line',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Radiance (nW/cm²/sr)',
                    data: values,
                    borderColor: '#3d7eb9',
                    backgroundColor: 'rgba(61,126,185,0.1)',
                    tension: 0.1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { y: { beginAtZero: true, grid: { color: '#333' } } }
            }
        });
        chartPopup.classList.remove('hidden');
    });
}

// Event listeners
authBtn.addEventListener('click', initEE);
analyzeBtn.addEventListener('click', () => {
    if (customDateToggle.classList.contains('active')) {
        const customDate = `${customYear.value}-${customMonth.value}-01`;
        runAnalysis(customDate);
    } else {
        runAnalysis();
    }
});
viewSelect.addEventListener('change', () => updateView(viewSelect.value));
thresholdSlider.addEventListener('input', () => {
    thresholdValue.textContent = thresholdSlider.value + '%';
});
opacitySlider.addEventListener('input', () => {
    opacityValue.textContent = Math.round(opacitySlider.value * 100) + '%';
    updateView(viewSelect.value);
});
advancedToggle.addEventListener('click', () => {
    advancedPanel.classList.toggle('hidden');
    advancedToggle.querySelector('i').classList.toggle('fa-cog');
    advancedToggle.querySelector('i').classList.toggle('fa-times');
});
customDateToggle.addEventListener('click', () => {
    customDateToggle.classList.toggle('active');
    customDatePanel.classList.toggle('hidden');
    customDateToggle.innerHTML = customDateToggle.classList.contains('active') ?
        '<i class="far fa-check-square"></i> Using custom date' :
        '<i class="far fa-square"></i> Use custom date';
});
presetSelect.addEventListener('change', (e) => {
    const key = e.target.value;
    if (!key) return;
    const p = presets[key];
    mapLeft.setView([p.lat, p.lon], p.zoom);
    periodSelect.value = p.period;
});
detectNodesBtn.addEventListener('click', detectNodes);
exportBtn.addEventListener('click', exportNodes);
guideToggle.addEventListener('click', () => {
    guideContent.classList.toggle('hidden');
});
closeChart.addEventListener('click', () => chartPopup.classList.add('hidden'));

// Start
initMaps();
// For EE to work, you must replace 'YOUR_CLIENT_ID' with a real OAuth 2.0 client ID from Google Cloud Console
// See https://developers.google.com/earth-engine/guides/client_js
// For demo purposes, we can skip auth and use a public key? Not possible. User must create project.
// In a real deployment, you'd include your client ID.

// For this example, we simulate by calling ee.initialize without auth (only works in local if signed in via Code Editor)
// But better to use the ee.data.authenticateViaOAuth flow as above.
// Since we cannot provide a client ID here, the user must insert their own.