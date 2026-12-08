// =========================================================
// SPASIS PROGRESS RECORDS - progress_records.js
//
// Flow:
// Division > District > Tehsil > Category
//
// Page open:
// - Top 5 stats = ALL database records
// - Table headings = visible
// - Table records = hidden
//
// Division select:  all records of the Division
// District select:  all records of the District
// Tehsil select:    all records of the Tehsil
// Category select:  records of the selected Category
//
// NEW:
// - Search bar (site name, plant type, lat, lng, status, remarks ...)
// - Edit / Delete buttons on every record (right side)
// =========================================================

(function () {

    'use strict';


    // =====================================================
    // SETTINGS
    // =====================================================

    const PAGE_SIZE = 20;

    const FIELDS = [
        { id: 'prxDivision', key: 'division' },
        { id: 'prxDistrict', key: 'district' },
        { id: 'prxTehsil',   key: 'tehsil' },
        { id: 'prxCategory', key: 'category' }
    ];

    const STATUS_COLORS = {
        completed:  '#237447',
        inprogress: '#1c5d86',
        hold:       '#d9822b',
        notstarted: '#8797a3'
    };

    // Table ke total columns (Actions ke saath)
    const TABLE_COLUMNS = 14;


    // =====================================================
    // STATE
    // =====================================================

    let allRows = [];
    let filtered = [];

    let page = 1;

    let sel = {
        division: '',
        district: '',
        tehsil: '',
        category: ''
    };

    // NEW: search text (normalized)
    let searchText = '';
    let searchTimer = null;

    let loadFailed = false;

    let prxMap = null;
    let markerLayer = null;
    let markerById = {};

    // Boundary layers
    let divisionBoundaryLayer = null;
    let districtBoundaryLayer = null;
    let tehsilBoundaryLayer = null;

    let boundaryRequestId = 0;


    // =====================================================
    // HELPERS
    // =====================================================

    const $ = id => document.getElementById(id);


    function esc(v) {
        return String(v ?? '').replace(/[&<>"']/g, m => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        }[m]));
    }


    // Lahore / lahore / LAHORE / extra spaces
    // will all be treated as the same
    function norm(v) {
        return String(v ?? '')
            .trim()
            .toLowerCase()
            .replace(/\s+/g, ' ');
    }


    function setText(id, value) {
        const el = $(id);

        if (el) {
            el.textContent = value ?? 0;
        }
    }


    function statusClass(v) {

        const s = norm(v);

        if (s === 'completed') {
            return 'completed';
        }

        if (s === 'in progress') {
            return 'inprogress';
        }

        if (s === 'on hold') {
            return 'hold';
        }

        return 'notstarted';
    }


    function plantKind(v) {

        const s = norm(v);

        if (/\bro\b/.test(s) || s.includes('reverse')) {
            return 'ro';
        }

        if (/\bmf\b/.test(s) || s.includes('media')) {
            return 'mf';
        }

        if (/\buf\b/.test(s) || s.includes('ultra')) {
            return 'uf';
        }

        // NEW: Source / OHR / Markaz-e-Aab
        if (s.includes('source')) {
            return 'source';
        }

        if (/\bohr\b/.test(s)) {
            return 'ohr';
        }

        if (s.includes('markaz')) {
            return 'markaz';
        }

        return '';
    }


    // =====================================================
    // TABLE BOX SHOW / HIDE
    // =====================================================

    function getTableBox() {

        return (
            $('prxRecordsBox') ||
            document.querySelector('.prx-table-box')
        );
    }


    function showRecordRows() {

        const box = getTableBox();

        if (box) {
            box.style.display = 'block';
        }
    }


    function hideRecordRows() {

        const body = $('prxBody');

        if (body) {
            body.style.display = 'none';
        }

        const pager = $('prxPager');

        if (pager) {
            pager.innerHTML = '';
        }
    }


    function showRecordBody() {

        const body = $('prxBody');

        if (body) {
            body.style.display = '';
        }
    }


    // =====================================================
    // LOAD DATA
    // =====================================================

    async function loadRecords() {

        loadFailed = false;

        try {

            const response = await fetch('/api/progress');

            if (!response.ok) {
                throw new Error('API error');
            }

            const data = await response.json();

            allRows = Array.isArray(data)
                ? data
                : [];

        } catch (error) {

            console.error('Progress load error:', error);

            allRows = [];

            loadFailed = true;
        }

        // Dropdown options
        buildOptions();

        // Page initial state
        initializePage();
    }


    // =====================================================
    // INITIAL PAGE STATE
    // =====================================================

    function initializePage() {

        sel = {
            division: '',
            district: '',
            tehsil: '',
            category: ''
        };

        page = 1;

        // Page khulte hi SAARE records
        filtered = allRows.slice();

        // Search reset
        searchText = '';

        const searchEl = $('prxSearch');

        if (searchEl) {
            searchEl.value = '';
        }

        updateSearchInfo();

        // Dropdown reset
        resetDropdowns();

        // Top 5 boxes = ALL DATABASE RECORDS
        renderStats(allRows);

        // RO / MF / UF also counted from ALL records
        renderPlantStats(allRows);

        // Table aur map: page khulte hi saare records
        showRecordRows();
        showRecordBody();

        renderTable();

        renderMap();
    }


    // =====================================================
    // RESET DROPDOWNS
    // =====================================================

    function resetDropdowns() {

        const division = $('prxDivision');
        const district = $('prxDistrict');
        const tehsil   = $('prxTehsil');
        const category = $('prxCategory');


        if (division) {
            division.value = '';
        }

        if (district) {

            district.innerHTML =
                '<option value="">Select District</option>';

            district.value = '';
            district.disabled = true;
        }

        if (tehsil) {

            tehsil.innerHTML =
                '<option value="">Select Tehsil</option>';

            tehsil.value = '';
            tehsil.disabled = true;
        }

        if (category) {

            category.innerHTML =
                '<option value="">Select Category</option>';

            category.value = '';
            category.disabled = true;
        }
    }


    // =====================================================
    // FILTER MATCH (dropdowns)
    // =====================================================

    function matches(row, skipKey = null) {

        return FIELDS.every(f => {

            if (f.key === skipKey) {
                return true;
            }

            if (!sel[f.key]) {
                return true;
            }

            return norm(row[f.key]) === sel[f.key];
        });
    }


    // =====================================================
    // NEW: SEARCH MATCH
    //
    // Site name, plant type, lat, lng, status, remarks,
    // division, district, tehsil, category - kisi mein bhi.
    // "ro lahore" likhein to dono words match hone chahiye.
    // =====================================================

    function rowMatchesSearch(row) {

        const haystack = norm([
            row.site_code,
            row.site_name,
            row.division,
            row.district,
            row.tehsil,
            row.category,
            row.plant_type,
            row.status,
            row.lat,
            row.lng,
            row.remarks
        ].join(' '));

        return searchText
            .split(' ')
            .every(word => haystack.includes(word));
    }


    function updateSearchInfo() {

        const info = $('prxSearchInfo');

        if (!info) {
            return;
        }

        if (searchText) {
            info.textContent = filtered.length + ' record(s) found';
        } else {
            info.textContent = '';
        }
    }


    // =====================================================
    // BUILD FILTER OPTIONS
    //
    // Division: all divisions
    // District: districts of the selected division
    // Tehsil:   tehsils of the selected district
    // Category: categories of the selected tehsil
    // =====================================================

    function buildOptions() {

        const divisionEl = $('prxDivision');
        const districtEl = $('prxDistrict');
        const tehsilEl   = $('prxTehsil');
        const categoryEl = $('prxCategory');


        // -------------------------------------------------
        // DIVISION
        // -------------------------------------------------

        if (divisionEl) {

            const labels = new Map();

            allRows.forEach(row => {

                const key = norm(row.division);

                if (key && !labels.has(key)) {
                    labels.set(key, String(row.division).trim());
                }
            });

            const current = sel.division;

            divisionEl.innerHTML =
                '<option value="">Select Division</option>';

            [...labels.entries()]
                .sort((a, b) => a[1].localeCompare(b[1]))
                .forEach(([key, label]) => {
                    divisionEl.appendChild(new Option(label, key));
                });

            divisionEl.value =
                labels.has(current)
                    ? current
                    : '';
        }


        // -------------------------------------------------
        // DISTRICT
        // -------------------------------------------------

        if (districtEl) {

            const labels = new Map();

            allRows
                .filter(row =>
                    !sel.division ||
                    norm(row.division) === sel.division
                )
                .forEach(row => {

                    const key = norm(row.district);

                    if (key && !labels.has(key)) {
                        labels.set(key, String(row.district).trim());
                    }
                });

            const current = sel.district;

            districtEl.innerHTML =
                '<option value="">Select District</option>';

            [...labels.entries()]
                .sort((a, b) => a[1].localeCompare(b[1]))
                .forEach(([key, label]) => {
                    districtEl.appendChild(new Option(label, key));
                });

            districtEl.value =
                labels.has(current)
                    ? current
                    : '';

            districtEl.disabled = !sel.division;
        }


        // -------------------------------------------------
        // TEHSIL
        // -------------------------------------------------

        if (tehsilEl) {

            const labels = new Map();

            allRows
                .filter(row =>
                    (!sel.division ||
                        norm(row.division) === sel.division) &&

                    (!sel.district ||
                        norm(row.district) === sel.district)
                )
                .forEach(row => {

                    const key = norm(row.tehsil);

                    if (key && !labels.has(key)) {
                        labels.set(key, String(row.tehsil).trim());
                    }
                });

            const current = sel.tehsil;

            tehsilEl.innerHTML =
                '<option value="">Select Tehsil</option>';

            [...labels.entries()]
                .sort((a, b) => a[1].localeCompare(b[1]))
                .forEach(([key, label]) => {
                    tehsilEl.appendChild(new Option(label, key));
                });

            tehsilEl.value =
                labels.has(current)
                    ? current
                    : '';

            tehsilEl.disabled = !sel.district;
        }


        // -------------------------------------------------
        // CATEGORY
        // -------------------------------------------------

        if (categoryEl) {

            const labels = new Map();

            allRows
                .filter(row =>
                    (!sel.division ||
                        norm(row.division) === sel.division) &&

                    (!sel.district ||
                        norm(row.district) === sel.district) &&

                    (!sel.tehsil ||
                        norm(row.tehsil) === sel.tehsil)
                )
                .forEach(row => {

                    const key = norm(row.category);

                    if (key && !labels.has(key)) {
                        labels.set(key, String(row.category).trim());
                    }
                });

            const current = sel.category;

            categoryEl.innerHTML =
                '<option value="">Select Category</option>';

            [...labels.entries()]
                .sort((a, b) => a[1].localeCompare(b[1]))
                .forEach(([key, label]) => {
                    categoryEl.appendChild(new Option(label, key));
                });

            categoryEl.value =
                labels.has(current)
                    ? current
                    : '';

            categoryEl.disabled = !sel.tehsil;
        }
    }


    // =====================================================
    // APPLY FILTERS (dropdowns + search)
    // =====================================================

    function applyFilters() {

        filtered = allRows
            .filter(row => matches(row, null))
            .filter(row => !searchText || rowMatchesSearch(row));

        page = 1;

        updateSearchInfo();


        // Kuch select/search na ho to filtered = saare records,
        // warna dropdown + search ke mutabiq filter
        renderStats(filtered);
        renderPlantStats(filtered);

        showRecordRows();
        showRecordBody();

        renderTable();

        renderMap();
    }


    // =====================================================
    // STATS
    // =====================================================

    function distinctCount(key, rows) {

        return new Set(
            rows
                .map(row => norm(row[key]))
                .filter(Boolean)
        ).size;
    }


    function renderStats(rows) {

        rows = Array.isArray(rows)
            ? rows
            : [];

        setText('prxCntDivision', distinctCount('division', rows));

        setText('prxCntDistrict', distinctCount('district', rows));

        setText('prxCntTehsil', distinctCount('tehsil', rows));

        setText('prxCntCategory', distinctCount('category', rows));

        setText('prxCntRecords', rows.length);
    }


    // =====================================================
    // RO / MF / UF
    // =====================================================

    function renderPlantStats(rows) {

        rows = Array.isArray(rows)
            ? rows
            : [];

        const count = {
            ro: 0,
            mf: 0,
            uf: 0,
            source: 0,
            ohr: 0,
            markaz: 0
        };

        rows.forEach(row => {

            const kind = plantKind(row.plant_type);

            if (kind) {
                count[kind]++;
            }
        });

        setText('prxPlantRO', count.ro);

        setText('prxPlantMF', count.mf);

        setText('prxPlantUF', count.uf);

        setText('prxPlantSource', count.source);

        setText('prxPlantOHR', count.ohr);

        setText('prxPlantMarkaz', count.markaz);
    }


    // =====================================================
    // TABLE HEADINGS
    // =====================================================

    function renderTableHeadings() {

        const head = $('prxHead');

        if (!head) {
            return;
        }

        head.innerHTML =
            '<tr>' +
                '<th>#</th>' +
                '<th>Site Code</th>' +
                '<th>Site Name</th>' +
                '<th>Division</th>' +
                '<th>District</th>' +
                '<th>Tehsil</th>' +
                '<th>Category</th>' +
                '<th>Plant Type</th>' +
                '<th>Status</th>' +
                '<th>Latitude</th>' +
                '<th>Longitude</th>' +
                '<th>Remarks</th>' +
                '<th>Images</th>' +
                '<th>Actions</th>' +
            '</tr>';
    }


    function renderImages(images) {

        let paths = [];

        try {
            if (Array.isArray(images)) {
                paths = images;
            } else if (typeof images === 'string' && images.trim()) {
                paths = JSON.parse(images);
            }
        } catch (error) {
            console.error('Images parse error:', error);
        }

        if (!Array.isArray(paths) || paths.length === 0) {
            return '<span class="prx-no-images">No Images</span>';
        }

        return paths.map(path => {

            if (typeof path !== 'string' || !path.trim()) {
                return '';
            }

            // Allow only local static image paths of this website.
            const cleanPath = path.trim();

            if (
                !cleanPath.startsWith('/static/uploads/progress_records/') ||
                cleanPath.includes('..')
            ) {
                return '';
            }

            const safePath = esc(cleanPath);

            return (
                '<a href="' + safePath + '" target="_blank" rel="noopener noreferrer">' +
                    '<img src="' + safePath + '" ' +
                    'alt="Progress photo" ' +
                    'class="prx-record-image" ' +
                    'loading="lazy">' +
                '</a>'
            );
        }).join('') || '<span class="prx-no-images">No Images</span>';
    }


    // =====================================================
    // TABLE
    // =====================================================

    function renderTable() {

        const head  = $('prxHead');
        const body  = $('prxBody');
        const pager = $('prxPager');
        const bar   = $('prxViewBar');

        if (!head || !body || !pager) {
            return;
        }

        renderTableHeadings();

        if (bar) {
            bar.innerHTML = '';
        }


        // NO RECORD
        if (!filtered.length) {

            body.innerHTML =
                '<tr>' +
                    '<td colspan="' + TABLE_COLUMNS + '" class="prx-empty">' +
                        (
                            loadFailed
                                ? 'Data could not be loaded. Please check the server.'
                                : 'No records found.'
                        ) +
                    '</td>' +
                '</tr>';

            pager.innerHTML = '';

            return;
        }


        // PAGINATION
        const totalPages = Math.ceil(filtered.length / PAGE_SIZE);

        if (page > totalPages) {
            page = totalPages;
        }

        const start = (page - 1) * PAGE_SIZE;

        const end = Math.min(start + PAGE_SIZE, filtered.length);

        const slice = filtered.slice(start, end);


        // RECORD ROWS
        body.innerHTML =
            slice.map((x, i) => {

                return (

                    '<tr data-id="' + Number(x.id) + '">' +

                        '<td>' + (start + i + 1) + '</td>' +

                        '<td>' + esc(x.site_code || '') + '</td>' +

                        '<td><b>' + esc(x.site_name) + '</b></td>' +

                        '<td>' + esc(x.division) + '</td>' +

                        '<td>' + esc(x.district) + '</td>' +

                        '<td>' + esc(x.tehsil) + '</td>' +

                        '<td>' + esc(x.category || '') + '</td>' +

                        '<td>' + esc(x.plant_type || '') + '</td>' +

                        '<td>' +
                            '<span class="prx-pill ' + statusClass(x.status) + '">' +
                                esc(x.status || '') +
                            '</span>' +
                        '</td>' +

                        '<td>' + esc(x.lat ?? '') + '</td>' +

                        '<td>' + esc(x.lng ?? '') + '</td>' +

                        '<td>' + esc(x.remarks || '') + '</td>' +

                        '<td class="prx-images-cell">' +
                            renderImages(x.images) +
                        '</td>' +

                        // NEW: EDIT / DELETE (right side)
                        '<td class="prx-actions-cell">' +

                            '<button type="button" ' +
                                'class="prx-act-btn prx-act-edit" ' +
                                'data-action="edit" ' +
                                'data-id="' + Number(x.id) + '">' +
                                '✏️ Edit' +
                            '</button>' +

                            '<button type="button" ' +
                                'class="prx-act-btn prx-act-images" ' +
                                'data-action="images" ' +
                                'data-id="' + Number(x.id) + '"' +
                                (hasImages(x) ? '' : ' disabled title="No images"') +
                                '>' +
                                '📥 Download Images' +
                            '</button>' +

                            '<button type="button" ' +
                                'class="prx-act-btn prx-act-delete" ' +
                                'data-action="delete" ' +
                                'data-id="' + Number(x.id) + '">' +
                                '🗑️ Delete' +
                            '</button>' +

                        '</td>' +

                    '</tr>'
                );

            }).join('');


        // PAGER
        pager.innerHTML =

            '<div>' +
                'Showing ' +
                '<strong>' + (start + 1) + '</strong>' +
                ' - ' +
                '<strong>' + end + '</strong>' +
                ' of ' +
                '<strong>' + filtered.length + '</strong>' +
                ' records' +
            '</div>' +

            (
                totalPages > 1

                    ?

                    '<div class="prx-pager-buttons">' +

                        '<button type="button" ' +
                            'data-page="' + (page - 1) + '"' +
                            (page <= 1 ? ' disabled' : '') +
                        '>◀ Previous</button>' +

                        '<span>' +
                            'Page ' +
                            '<strong>' + page + '</strong>' +
                            ' of ' +
                            '<strong>' + totalPages + '</strong>' +
                        '</span>' +

                        '<button type="button" ' +
                            'data-page="' + (page + 1) + '"' +
                            (page >= totalPages ? ' disabled' : '') +
                        '>Next ▶</button>' +

                    '</div>'

                    :

                    ''
            );
    }


    // =====================================================
    // MAP INIT
    // =====================================================
    function initMap() {

        const el = $('prxMap');

        if (!el || !window.L) {
            console.error('Progress map: element or Leaflet not found.');
            return;
        }

        prxMap = L.map(el).setView([31.5204, 74.3587], 7);

        const osm = L.tileLayer(
            'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
            {
                attribution: '© OpenStreetMap contributors'
            }
        ).addTo(prxMap);

        // GPS / Progress points
        markerLayer = L.layerGroup().addTo(prxMap);

        // Administrative boundaries
        divisionBoundaryLayer = L.layerGroup().addTo(prxMap);
        districtBoundaryLayer = L.layerGroup().addTo(prxMap);
        tehsilBoundaryLayer = L.layerGroup().addTo(prxMap);

        // Map layer control
        L.control.layers(
            {
                'OpenStreetMap': osm
            },
            {
                'Division Boundary': divisionBoundaryLayer,
                'District Boundary': districtBoundaryLayer,
                'Tehsil Boundary': tehsilBoundaryLayer,
                'GPS / Progress Points': markerLayer
            },
            {
                collapsed: true
            }
        ).addTo(prxMap);

        L.control.scale({
            imperial: false,
            position: 'bottomleft'
        }).addTo(prxMap);

        setTimeout(() => {
            prxMap.invalidateSize();
        }, 300);
    }


    // =====================================================
    // ADMINISTRATIVE BOUNDARIES
    // =====================================================

    function clearBoundaryLayer(layer) {

        if (layer) {
            layer.clearLayers();
        }
    }


    // Boundary styles
    function boundaryStyle(type) {

        const styles = {

            division: {
                color: '#0b3d62',
                weight: 3,
                dashArray: '8,5',
                fillOpacity: 0,
                opacity: 0.95
            },

            district: {
                color: '#d9822b',
                weight: 2.5,
                dashArray: '4,4',
                fillOpacity: 0.04,
                opacity: 0.95
            },

            tehsil: {
                color: '#1e9e5a',
                weight: 2.5,
                fillOpacity: 0.14,
                opacity: 0.95
            }
        };

        return styles[type];
    }


    // Boundary popup
    function boundaryPopup(item) {

        return (
            '<b>' + esc((item.type || '').toUpperCase()) +
            ' BOUNDARY</b><br>' +

            '<b>Name:</b> ' + esc(item.name) +

            (item.division
                ? '<br><b>Division:</b> ' + esc(item.division)
                : '') +

            (item.district
                ? '<br><b>District:</b> ' + esc(item.district)
                : '') +

            (item.tehsil
                ? '<br><b>Tehsil:</b> ' + esc(item.tehsil)
                : '')
        );
    }


    // Load boundary from Flask API
    async function loadBoundaryLayer(layerGroup, type, params) {

        clearBoundaryLayer(layerGroup);

        if (!layerGroup) return;

        try {

            const qs = new URLSearchParams(params);

            qs.set('type', type);

            const response = await fetch(
                '/map_boundaries?' + qs.toString()
            );

            if (!response.ok) {
                throw new Error('Boundary API failed: ' + response.status);
            }

            const data = await response.json();

            if (!Array.isArray(data)) return;

            data.forEach(item => {

                if (!item.geometry) return;

                const geoLayer = L.geoJSON(
                    {
                        type: 'Feature',
                        geometry: item.geometry,
                        properties: {}
                    },
                    {
                        style: boundaryStyle(type)
                    }
                );

                geoLayer.bindPopup(boundaryPopup(item));

                geoLayer.addTo(layerGroup);
            });

        } catch (error) {

            console.error(type + ' boundary error:', error);
        }
    }


    // Fit map to BOTH boundaries and GPS points
    function fitMapToAllLayers() {

        if (!prxMap) return;

        const groups = [
            markerLayer,
            divisionBoundaryLayer,
            districtBoundaryLayer,
            tehsilBoundaryLayer
        ];

        const combined = L.featureGroup();

        groups.forEach(group => {

            if (!group || !group.getLayers().length) return;

            group.getLayers().forEach(layer => {
                combined.addLayer(layer);
            });
        });

        const bounds = combined.getBounds();

        if (bounds.isValid()) {

            prxMap.fitBounds(bounds, {
                padding: [35, 35],
                maxZoom: 14
            });
        }
    }


    // Load boundaries according to selected filters
    async function loadSelectedBoundaries() {

        if (!prxMap) return;

        const requestId = ++boundaryRequestId;

        const division = $('prxDivision').value;
        const district = $('prxDistrict').value;
        const tehsil = $('prxTehsil').value;

        // Clear previous boundaries
        clearBoundaryLayer(divisionBoundaryLayer);
        clearBoundaryLayer(districtBoundaryLayer);
        clearBoundaryLayer(tehsilBoundaryLayer);

        if (!division) return;

        // Division boundary
        await loadBoundaryLayer(
            divisionBoundaryLayer,
            'division',
            {
                division: division
            }
        );

        if (requestId !== boundaryRequestId) return;

        // District boundary
        if (district) {

            await loadBoundaryLayer(
                districtBoundaryLayer,
                'district',
                {
                    division: division,
                    district: district
                }
            );
        }

        if (requestId !== boundaryRequestId) return;

        // Tehsil boundary
        if (district && tehsil) {

            await loadBoundaryLayer(
                tehsilBoundaryLayer,
                'tehsil',
                {
                    division: division,
                    district: district,
                    tehsil: tehsil
                }
            );
        }

        if (requestId !== boundaryRequestId) return;

        // Show boundaries AND all filtered GPS points
        fitMapToAllLayers();
    }


    // =====================================================
    // MAP POPUP
    // =====================================================

    function popupHTML(x) {

        return (

            '<div style="min-width:190px">' +

                '<b>' + esc(x.site_name) + '</b>' +

                (x.site_code
                    ? ' <small>(' + esc(x.site_code) + ')</small>'
                    : '') +

                '<br>' +

                esc(x.division) + ' / ' +
                esc(x.district) + ' / ' +
                esc(x.tehsil) +

                '<br>' +

                '<b>Category:</b> ' + esc(x.category || 'N/A') +

                '<br>' +

                '<b>Plant Type:</b> ' + esc(x.plant_type || 'N/A') +

                '<br>' +

                '<b>Status:</b> ' + esc(x.status || 'N/A') +

                '<br>' +

                esc(x.lat) + ', ' + esc(x.lng) +

            '</div>'
        );
    }


    // =====================================================
    // RENDER MAP
    // =====================================================

    function renderMap() {

        if (!prxMap || !markerLayer) {
            return;
        }

        markerLayer.clearLayers();

        markerById = {};

        const bounds = [];

        filtered.forEach(x => {

            const lat = parseFloat(x.lat);

            const lng = parseFloat(x.lng);

            if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
                return;
            }

            const color = STATUS_COLORS[statusClass(x.status)];

            const marker =
                L.circleMarker(
                    [lat, lng],
                    {
                        radius: 7,
                        color: color,
                        fillColor: color,
                        fillOpacity: 0.9,
                        weight: 1
                    }
                ).bindPopup(popupHTML(x));

            marker.addTo(markerLayer);

            markerById[x.id] = marker;

            bounds.push([lat, lng]);
        });


        // MAP ZOOM
        if (bounds.length === 1) {

            prxMap.setView(bounds[0], 14);

        } else if (bounds.length > 1) {

            prxMap.fitBounds(
                bounds,
                {
                    padding: [30, 30],
                    maxZoom: 14
                }
            );

        } else {

            prxMap.setView([31.5204, 74.3587], 7);
        }
    }


    // =====================================================
    // FOCUS RECORD
    // =====================================================

    function focusRecord(id) {

        const marker = markerById[id];

        if (!marker || !prxMap) {
            return;
        }

        prxMap.setView(marker.getLatLng(), 16);

        marker.openPopup();

        const mapEl = $('prxMap');

        if (mapEl) {

            mapEl.scrollIntoView({
                behavior: 'smooth',
                block: 'center'
            });
        }
    }


    // =====================================================
    // NEW: EDIT / DELETE
    // =====================================================

    // Edit / delete ke baad dropdowns aur list dobara theek karein
    function refreshAfterChange() {

        // Pehle options dobara banayein (jo value ab nahi rahi wo reset)
        buildOptions();

        // Dropdown ki asli value se sel update
        sel.division = $('prxDivision') ? $('prxDivision').value : '';
        sel.district = $('prxDistrict') ? $('prxDistrict').value : '';
        sel.tehsil   = $('prxTehsil')   ? $('prxTehsil').value   : '';
        sel.category = $('prxCategory') ? $('prxCategory').value : '';

        buildOptions();

        const keepPage = page;

        applyFilters();

        // Isi page par rahein (agar page maujood ho)
        if (filtered.length) {

            const totalPages = Math.ceil(filtered.length / PAGE_SIZE);

            page = Math.min(keepPage, totalPages);

            renderTable();
        }
    }


    function openEditModal(id) {

        const r = allRows.find(x => Number(x.id) === id);

        if (!r) {
            return;
        }

        // Category select mein purani/ghair-maroof value ho to option add karein
        const catEl = $('prxEditCategory');

        const catValue = String(r.category || '').trim();

        if (catValue &&
            ![...catEl.options].some(o => o.value === catValue)) {

            catEl.appendChild(new Option(catValue, catValue));
        }

        // Status select mein bhi
        const statusEl = $('prxEditStatus');

        const statusValue = String(r.status || '').trim() || 'In Progress';

        if (![...statusEl.options].some(o => o.value === statusValue)) {

            statusEl.appendChild(new Option(statusValue, statusValue));
        }

        $('prxEditId').value       = id;
        catEl.value                = catValue || 'Under Execution';
        $('prxEditSiteCode').value = r.site_code || '';
        $('prxEditSite').value     = r.site_name || '';
        $('prxEditPlant').value    = r.plant_type || '';
        statusEl.value             = statusValue;
        $('prxEditLat').value      = r.lat ?? '';
        $('prxEditLng').value      = r.lng ?? '';
        $('prxEditRemarks').value  = r.remarks || '';
        $('prxEditError').textContent = '';

        $('prxEditModal').style.display = 'flex';

        $('prxEditSite').focus();
    }


    function closeEditModal() {

        const modal = $('prxEditModal');

        if (modal) {
            modal.style.display = 'none';
        }
    }


    async function saveEdit(e) {

        e.preventDefault();

        const errEl   = $('prxEditError');
        const saveBtn = $('prxEditSave');

        const id  = Number($('prxEditId').value);
        const lat = parseFloat($('prxEditLat').value);
        const lng = parseFloat($('prxEditLng').value);

        if (!$('prxEditSiteCode').value.trim()) {
            errEl.textContent = 'Site Code is required.';
            return;
        }

        if (!$('prxEditSite').value.trim()) {
            errEl.textContent = 'Site Name is required.';
            return;
        }

        if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
            errEl.textContent = 'Latitude is invalid (must be between -90 and 90).';
            return;
        }

        if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
            errEl.textContent = 'Longitude is invalid (must be between -180 and 180).';
            return;
        }

        const payload = {
            category:   $('prxEditCategory').value,
            site_code:  $('prxEditSiteCode').value.trim(),
            site_name:  $('prxEditSite').value.trim(),
            plant_type: $('prxEditPlant').value.trim(),
            status:     $('prxEditStatus').value,
            lat:        lat,
            lng:        lng,
            remarks:    $('prxEditRemarks').value.trim()
        };

        errEl.textContent = '';

        if (saveBtn) {
            saveBtn.disabled = true;
        }

        try {

            const res = await fetch('/api/progress/' + id, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {

                let msg = 'Could not save (' + res.status + ').';

                try {
                    const data = await res.json();
                    if (data && data.error) {
                        msg = data.error;
                    }
                } catch (ignore) {}

                throw new Error(msg);
            }

            // Local data update
            const row = allRows.find(x => Number(x.id) === id);

            if (row) {
                Object.assign(row, payload);
            }

            closeEditModal();

            refreshAfterChange();

        } catch (err) {

            console.error('Edit error:', err);

            errEl.textContent = err.message || 'Could not save. Please check the server.';

        } finally {

            if (saveBtn) {
                saveBtn.disabled = false;
            }
        }
    }


    async function deleteRecord(id) {

        const r = allRows.find(x => Number(x.id) === id);

        if (!r) {
            return;
        }

        const ok = confirm(
            'Are you sure you want to delete "' + (r.site_name || 'this record') +
            '"?\n\n' +
            'Its photos will also be deleted. This cannot be undone.'
        );

        if (!ok) {
            return;
        }

        try {

            const res = await fetch('/api/progress/' + id, {
                method: 'DELETE'
            });

            if (!res.ok) {
                throw new Error('Delete failed: ' + res.status);
            }

            allRows = allRows.filter(x => Number(x.id) !== id);

            refreshAfterChange();

        } catch (err) {

            console.error('Delete error:', err);

            alert('❌ The record could not be deleted. Please check the server.');
        }
    }


    // =====================================================
    // DOWNLOAD IMAGES (ZIP)
    // Folder structure inside the ZIP:  District / Site Name / photo.jpg
    // =====================================================

    function hasImages(row) {

        return Array.isArray(row.images) && row.images.length > 0;
    }


    async function downloadImages(ids, btn) {

        if (!ids || !ids.length) {

            alert('There are no images to download.');

            return;
        }

        const oldText = btn ? btn.textContent : '';

        if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ Preparing...';
        }

        try {

            const res = await fetch('/api/progress/images-zip', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids: ids })
            });

            if (!res.ok) {

                let msg = 'Images could not be downloaded (' + res.status + ').';

                try {
                    const data = await res.json();
                    if (data && data.error) {
                        msg = data.error;
                    }
                } catch (ignore) {}

                throw new Error(msg);
            }

            // File name from the server
            let fileName = 'SPASIS_Images.zip';

            const cd = res.headers.get('Content-Disposition') || '';

            const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);

            if (m) {
                fileName = decodeURIComponent(m[1]);
            }

            const blob = await res.blob();

            const link = document.createElement('a');

            link.href = URL.createObjectURL(blob);
            link.download = fileName;

            document.body.appendChild(link);
            link.click();
            link.remove();

            setTimeout(() => URL.revokeObjectURL(link.href), 2000);

        } catch (err) {

            console.error('Images download error:', err);

            alert('❌ ' + (err.message || 'Images could not be downloaded.'));

        } finally {

            if (btn) {
                btn.disabled = false;
                btn.textContent = oldText;
            }
        }
    }


    // =====================================================
    // DOWNLOAD LIST PDF
    // =====================================================

    function downloadListPDF() {

        try {

            if (!window.jspdf || !window.jspdf.jsPDF) {

                alert('❌ The jsPDF library failed to load.');

                return;
            }

            if (!filtered.length) {

                alert('There are no records in the list.');

                return;
            }

            const { jsPDF } = window.jspdf;

            const doc =
                new jsPDF({
                    orientation: 'landscape',
                    unit: 'mm',
                    format: 'a4'
                });

            doc.setFontSize(16);

            doc.setFont(undefined, 'bold');

            doc.text('SPASIS Progress Records', 10, 12);

            doc.setFontSize(9);

            doc.setFont(undefined, 'normal');

            doc.text(
                'Total Records: ' +
                filtered.length +
                '   |   Generated: ' +
                new Date().toLocaleString(),
                10,
                18
            );

            const headers = [
                '#',
                'Site Code',
                'Site Name',
                'Division',
                'District',
                'Tehsil',
                'Category',
                'Plant',
                'Status',
                'Latitude',
                'Longitude'
            ];

            const widths = [8, 22, 35, 26, 28, 28, 28, 24, 24, 27, 27];

            const startX = 10;

            const rowHeight = 8;

            let y = 24;


            function drawHeader() {

                let x = startX;

                doc.setFontSize(7);

                doc.setFont(undefined, 'bold');

                headers.forEach((h, i) => {

                    doc.setFillColor(11, 61, 98);

                    doc.setDrawColor(11, 61, 98);

                    doc.rect(x, y, widths[i], rowHeight, 'FD');

                    doc.setTextColor(255, 255, 255);

                    doc.text(h, x + 2, y + 5);

                    x += widths[i];
                });

                doc.setFont(undefined, 'normal');

                doc.setTextColor(0, 0, 0);

                y += rowHeight;
            }


            drawHeader();


            filtered.forEach((item, index) => {

                if (y > 190) {

                    doc.addPage();

                    y = 12;

                    drawHeader();
                }

                const row = [
                    index + 1,
                    item.site_code,
                    item.site_name,
                    item.division,
                    item.district,
                    item.tehsil,
                    item.category,
                    item.plant_type,
                    item.status,
                    item.lat,
                    item.lng
                ];

                let x = startX;

                doc.setFontSize(7);

                row.forEach((value, i) => {

                    doc.setDrawColor(180, 180, 180);

                    doc.rect(x, y, widths[i], rowHeight);

                    const lines =
                        doc.splitTextToSize(
                            String(value ?? ''),
                            widths[i] - 4
                        );

                    doc.text(lines[0] || '', x + 2, y + 5);

                    x += widths[i];
                });

                y += rowHeight;
            });

            doc.save('SPASIS_Progress_Records.pdf');

        } catch (error) {

            console.error('PDF error:', error);

            alert(
                '❌ PDF could not be downloaded.\n\n' +
                error.message
            );
        }
    }


    // =====================================================
    // PRINT MAP
    // =====================================================

    function printMap() {

        if (!prxMap) {

            alert('The map has not loaded.');

            return;
        }

        const center = prxMap.getCenter();

        const zoom = prxMap.getZoom();

        const points =
            filtered
                .filter(x =>
                    Number.isFinite(parseFloat(x.lat)) &&
                    Number.isFinite(parseFloat(x.lng))
                )
                .map(x => ({
                    lat: parseFloat(x.lat),
                    lng: parseFloat(x.lng),
                    color: STATUS_COLORS[statusClass(x.status)],
                    popup: popupHTML(x)
                }));

        const w =
            window.open('', '_blank', 'width=1200,height=900');

        if (!w) {

            alert('Popup is blocked. Please allow popups in your browser.');

            return;
        }

        const safePoints =
            JSON.stringify(points).replace(/</g, '\\u003c');

        w.document.write(

            '<!DOCTYPE html>' +

            '<html>' +

            '<head>' +

                '<meta charset="UTF-8">' +

                '<title>SPASIS Progress Map</title>' +

                '<link rel="stylesheet" ' +
                    'href="https://unpkg.com/leaflet/dist/leaflet.css">' +

                '<style>' +

                    'html,body{margin:0;height:100%}' +

                    '#m{width:100%;height:100vh}' +

                    '@media print{@page{size:landscape;margin:0}}' +

                '</style>' +

            '</head>' +

            '<body>' +

                '<div id="m"></div>' +

                '<script src="https://unpkg.com/leaflet/dist/leaflet.js"><\/script>' +

                '<script>' +

                    'var pts=' + safePoints + ';' +

                    'var m=L.map("m").setView([' +
                        center.lat + ',' + center.lng +
                    '],' + zoom + ');' +

                    'L.tileLayer(' +
                        '"https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",' +
                        '{attribution:"© OpenStreetMap"}' +
                    ').addTo(m);' +

                    'pts.forEach(function(p){' +

                        'L.circleMarker(' +
                            '[p.lat,p.lng],' +
                            '{radius:7,color:p.color,fillColor:p.color,' +
                            'fillOpacity:.9,weight:1}' +
                        ')' +

                        '.addTo(m)' +

                        '.bindPopup(p.popup);' +

                    '});' +

                    'setTimeout(function(){' +

                        'm.invalidateSize();' +

                        'window.focus();' +

                        'window.print();' +

                    '},2500);' +

                '<\/script>' +

            '</body>' +

            '</html>'
        );

        w.document.close();
    }


    // =====================================================
    // EXPORT CSV
    // =====================================================

    function exportCSV() {

        if (!filtered.length) {

            alert('There are no records to export.');

            return;
        }

        const head = [
            'Site Code',
            'Site Name',
            'Division',
            'District',
            'Tehsil',
            'Category',
            'Plant Type',
            'Status',
            'Latitude',
            'Longitude',
            'GPS Accuracy',
            'Remarks',
            'Added On'
        ];

        const q = v =>
            '"' +
            String(v ?? '').replace(/"/g, '""') +
            '"';

        const lines = [
            head.map(q).join(',')
        ];

        filtered.forEach(x => {

            lines.push([
                x.site_code,
                x.site_name,
                x.division,
                x.district,
                x.tehsil,
                x.category,
                x.plant_type,
                x.status,
                x.lat,
                x.lng,
                x.accuracy,
                x.remarks,
                x.created_at
            ].map(q).join(','));
        });

        const blob =
            new Blob(
                ['\uFEFF' + lines.join('\r\n')],
                { type: 'text/csv;charset=utf-8;' }
            );

        const link = document.createElement('a');

        link.href = URL.createObjectURL(blob);

        link.download = 'SPASIS_Progress_Records.csv';

        document.body.appendChild(link);

        link.click();

        link.remove();

        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }


    // =====================================================
    // EVENTS
    // =====================================================

    function bindEvents() {

        // DIVISION > DISTRICT > TEHSIL > CATEGORY
        FIELDS.forEach(f => {

            const el = $(f.id);

            if (!el) {
                return;
            }

            el.addEventListener('change', e => {

                sel[f.key] = e.target.value;

                // Parent change hone par child selections clear
                if (f.key === 'division') {

                    sel.district = '';
                    sel.tehsil = '';
                    sel.category = '';

                } else if (f.key === 'district') {

                    sel.tehsil = '';
                    sel.category = '';

                } else if (f.key === 'tehsil') {

                    sel.category = '';
                }

                buildOptions();

                applyFilters();

                // Load selected administrative boundaries
                loadSelectedBoundaries();
            });
        });


        // NEW: SEARCH BAR
        const search = $('prxSearch');

        if (search) {

            search.addEventListener('input', e => {

                const value = e.target.value;

                clearTimeout(searchTimer);

                // Thora sa ruk kar search (har key par map na hile)
                searchTimer = setTimeout(() => {

                    searchText = norm(value);

                    applyFilters();

                }, 200);
            });
        }


        // TABLE CLICK: Edit / Delete buttons, ya row par click = map focus
        const body = $('prxBody');

        if (body) {

            body.addEventListener('click', e => {

                // NEW: Edit / Delete buttons
                const btn = e.target.closest('button[data-action]');

                if (btn) {

                    const id = Number(btn.dataset.id);

                    if (btn.dataset.action === 'edit') {
                        openEditModal(id);
                    }

                    if (btn.dataset.action === 'images') {
                        downloadImages([id], btn);
                    }

                    if (btn.dataset.action === 'delete') {
                        deleteRecord(id);
                    }

                    return;
                }

                // Image link par click ho to map focus na ho
                if (e.target.closest('a')) {
                    return;
                }

                // Row click par ab kuch nahi hota (map par jana band).
                // Map detail ke liye map ke marker par click karein.
            });
        }


        // NEW: EDIT POPUP
        const editForm = $('prxEditForm');

        if (editForm) {
            editForm.addEventListener('submit', saveEdit);
        }

        const editCancel = $('prxEditCancel');

        if (editCancel) {
            editCancel.addEventListener('click', closeEditModal);
        }

        // Popup ke bahar (andheri jagah) click = band
        const editModal = $('prxEditModal');

        if (editModal) {

            editModal.addEventListener('click', e => {

                if (e.target === editModal) {
                    closeEditModal();
                }
            });
        }

        // Esc dabane par popup band
        document.addEventListener('keydown', e => {

            if (e.key === 'Escape') {
                closeEditModal();
            }
        });


        // PAGINATION
        const pager = $('prxPager');

        if (pager) {

            pager.addEventListener('click', e => {

                const btn = e.target.closest('button[data-page]');

                if (btn && !btn.disabled) {

                    page = Number(btn.dataset.page);

                    renderTable();

                    const tableBox = document.querySelector('.prx-table-box');

                    if (tableBox) {

                        tableBox.scrollIntoView({
                            behavior: 'smooth',
                            block: 'start'
                        });
                    }
                }
            });
        }


        // PDF
        const pdf = $('prxBtnPDF');

        if (pdf) {
            pdf.addEventListener('click', downloadListPDF);
        }

        // DOWNLOAD IMAGES OF ALL RECORDS IN THE CURRENT LIST
        const imgBtn = $('prxBtnImages');

        if (imgBtn) {

            imgBtn.addEventListener('click', () => {

                const ids = filtered
                    .filter(hasImages)
                    .map(x => Number(x.id));

                if (!ids.length) {

                    alert('There are no images in the current list.');

                    return;
                }

                downloadImages(ids, imgBtn);
            });
        }

        // PRINT MAP
        const print = $('prxBtnPrint');

        if (print) {
            print.addEventListener('click', printMap);
        }

        // CSV
        const csv = $('prxBtnCSV');

        if (csv) {
            csv.addEventListener('click', exportCSV);
        }

        // REFRESH
        const refresh = $('prxBtnRefresh');

        if (refresh) {

            refresh.addEventListener('click', () => {

                // Page ko initial state par wapas
                initializePage();

                // Fresh DB data
                loadRecords();
            });
        }
    }


    // =====================================================
    // START
    // =====================================================

    function start() {

        bindEvents();

        initMap();

        loadRecords();
    }


    if (document.readyState === 'loading') {

        document.addEventListener('DOMContentLoaded', start);

    } else {

        start();
    }


})();