/* ============================================
   APP.JS - Web App Chấm Công
   Core logic: Fetch, Parse, Render
   ============================================ */

// ============ State ============
const state = {
  sheetUrl: '',
  rawData: [],
  employeeData: [],
  currentEmployee: null,
  currentMonth: new Date().getMonth(),
  currentYear: new Date().getFullYear(),
  recentSearches: [],
  isLoading: false,
  lastFetchTime: null,
};

// Auto-refresh interval: 5 minutes
const CACHE_DURATION_MS = 5 * 60 * 1000;

// ============ Config Keys ============
const STORAGE_KEYS = {
  SHEET_URL: 'attendance_sheet_url',
  RECENT_SEARCHES: 'attendance_recent_searches',
  THEME: 'attendance_theme',
  LAST_CODE: 'attendance_last_code',
  ANNOUNCEMENT: 'attendance_announcement',
  FEEDBACK: 'attendance_feedback',
};

// ============ Column Mapping ============
// Maps display-friendly keys to the exact Google Sheets column headers
const COL = {
  eventId: 'Event ID',
  vendor: 'Vendor',
  code: 'Mã CTV',
  type: 'Loại CTV',
  department: 'Bộ phận',
  team: 'Team',
  location: 'Địa điểm',
  name: 'Họ và tên',
  gender: 'Giới tính',
  date: 'Ngày',
  dayOfWeek: 'Thứ',
  actualIn: 'Giờ vào thực tế',
  actualOut: 'Giờ ra thực tế',
  calcIn: 'Giờ vào - Tính công',
  calcOut: 'Giờ ra - Tính công',
  totalHours: 'Tổng giờ',
  nightBreak: 'Giờ nghỉ ĐÊM',
  dayBreak: 'Giờ nghỉ NGÀY',
  totalWorkHours: 'Tổng giờ làm việc',
  expectedOT: 'OT dự kiến',
  actualOT: 'OT thực tế',
  actualCOT: 'COT  Thực tế',
  nightCOT: 'COT  Đêm Thực tế',
  totalBasicHours: 'Tổng giờ cơ bản',
  totalCalcHours: 'Tổng giờ làm việc tính công',
  workDays: 'Ngày công',
  shift: 'Ca chấm công',
  attendanceMethod: 'Hình thức chấm công',
  workstation: 'Workstation',
  attendancePerson: 'Người chấm công dành cho chấm công thẻ',
  claimStatus: 'Claim công',
  cicoStatus: 'CI-CO (1)',
  deptStatus: 'Department (2)',
  wsStatus: 'Workstation (3)',
  methodStatus: 'Hình thức chấm công (4)',
  shiftStatus: 'Ca chấm công (5)',
};

// ============ DOM Elements ============
const $ = (id) => document.getElementById(id);

// ============ Init ============
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  loadConfig();
  loadAnnouncement();
  updateScheduleTimeline();
  initFeedback();
  setupEventListeners();
  checkUrlParams();
});

function initTheme() {
  const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME) || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);
  updateThemeIcon(savedTheme);
}

async function loadConfig() {
  const MASTER_CONFIG_URL = 'https://docs.google.com/spreadsheets/d/1zVfMsLBS7stVOZcdSUbiz6Zk-y97p7J01uagE6o3-XY/edit?gid=0#gid=0';
  
  // Load recent searches
  try {
    state.recentSearches = JSON.parse(localStorage.getItem(STORAGE_KEYS.RECENT_SEARCHES) || '[]');
  } catch {
    state.recentSearches = [];
  }
  
  showScreen('search');
  renderRecentSearches();

  const select = $('regionSelect');
  if (select) {
    try {
      const csvUrl = getSheetCsvUrl(MASTER_CONFIG_URL);
      const response = await fetch(csvUrl);
      if (!response.ok) throw new Error('Không thể tải Master Config');
      
      const csvText = await response.text();
      const data = parseCSV(csvText, false); // pass false to disable employee code filtering
      
      select.innerHTML = '';
      if (data.length === 0) {
        select.innerHTML = '<option value="">Chưa có dữ liệu khu vực</option>';
      } else {
        data.forEach(row => {
          // Support multiple header namings
          const regionName = row['Khu Vực'] || row['Khu vực'] || Object.values(row)[0];
          const regionLink = row['Link Dữ Liệu'] || row['Link dữ liệu'] || row['Link Google Sheets'] || Object.values(row)[1];
          
          if (regionName && regionLink) {
            const option = document.createElement('option');
            option.value = regionLink;
            option.textContent = regionName;
            select.appendChild(option);
          }
        });
        
        // Restore last selected region
        const savedRegion = localStorage.getItem('SELECTED_REGION');
        if (savedRegion && Array.from(select.options).some(opt => opt.value === savedRegion)) {
          select.value = savedRegion;
        }
        
        // Set initial state
        state.sheetUrl = select.value;
        localStorage.setItem(STORAGE_KEYS.SHEET_URL, state.sheetUrl);
        
        select.addEventListener('change', (e) => {
          state.sheetUrl = e.target.value;
          localStorage.setItem('SELECTED_REGION', state.sheetUrl);
          localStorage.setItem(STORAGE_KEYS.SHEET_URL, state.sheetUrl);
        });
      }
    } catch (error) {
      console.error('Lỗi tải cấu hình gốc:', error);
      select.innerHTML = '<option value="">Lỗi tải danh sách khu vực</option>';
    }
  }

  // Auto-search last code
  const lastCode = localStorage.getItem(STORAGE_KEYS.LAST_CODE);
  if (lastCode) {
    $('searchInput').value = lastCode;
  }
}

function setupEventListeners() {
  // Enter key to search
  $('searchInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSearch();
  });


  // Theme toggle
  $('themeToggle')?.addEventListener('click', toggleTheme);

  // Day detail close
  $('dayDetailClose')?.addEventListener('click', closeDayDetail);
  $('dayDetailOverlay')?.addEventListener('click', closeDayDetail);

  // Escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDayDetail();
  });

  // Auto-refresh when page becomes visible again
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isCacheExpired()) {
      silentRefresh();
    }
  });

  // Auto-refresh every 5 minutes
  setInterval(() => {
    if (!document.hidden && isCacheExpired()) {
      silentRefresh();
    }
  }, CACHE_DURATION_MS);
}

function checkUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');

  // Xóa param ?sheet khỏi URL để tránh lỗi dính URL cũ từ bookmark
  if (params.has('sheet')) {
    params.delete('sheet');
    const newUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
    window.history.replaceState({}, '', newUrl);
  }

  if (code) {
    $('searchInput').value = code;
    handleSearch();
  }
}

// ============ Screen Management ============
function showScreen(screen) {
  $('setupScreen').style.display = screen === 'setup' ? 'flex' : 'none';
  $('searchSection').style.display = screen === 'search' || screen === 'results' ? 'block' : 'none';
  $('resultsSection').style.display = screen === 'results' ? 'block' : 'none';
  $('emptyState').style.display = screen === 'empty' ? 'block' : 'none';
  $('errorState').style.display = screen === 'error' ? 'block' : 'none';
}


// ============ Theme ============
function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem(STORAGE_KEYS.THEME, next);
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  const btn = $('themeToggle');
  if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
}

// ============ Search ============
async function handleSearch() {
  const code = $('searchInput').value.trim().toUpperCase();
  if (!code) {
    showToast('Vui lòng nhập mã CTV', 'warning');
    $('searchInput').focus();
    return;
  }

  if (state.isLoading) return;
  state.isLoading = true;
  setSearchLoading(true);

  try {
    // Fetch data if not cached or cache expired
    if (state.rawData.length === 0 || isCacheExpired()) {
      await fetchSheetData();
    }

    // Filter by employee code
    const employeeData = state.rawData.filter(
      (row) => row[COL.code]?.toUpperCase() === code
    );

    if (employeeData.length === 0) {
      showScreen('search');
      $('emptyState').style.display = 'block';
      $('emptyStateDesc').textContent = `Không tìm thấy dữ liệu cho mã CTV "${code}". Vui lòng kiểm tra lại mã hoặc liên hệ quản lý.`;
      showToast(`Không tìm thấy mã CTV: ${code}`, 'warning');
    } else {
      state.employeeData = employeeData;
      state.currentEmployee = {
        code: employeeData[0][COL.code] || employeeData[0]['__col_2'] || 'N/A',
        name: employeeData[0][COL.name] || employeeData[0]['__col_7'] || 'Unknown',
        department: employeeData[0][COL.department] || employeeData[0]['__col_4'] || 'N/A',
        team: employeeData[0][COL.team],
        location: employeeData[0][COL.location] || employeeData[0]['__col_6'] || 'N/A',
        type: employeeData[0][COL.type],
        gender: employeeData[0][COL.gender],
        vendor: employeeData[0][COL.vendor],
      };

      // Auto-detect the latest month with data
      autoSelectMonth(employeeData);

      // Save to recent searches
      addRecentSearch(code);
      localStorage.setItem(STORAGE_KEYS.LAST_CODE, code);

      // Render everything
      showScreen('results');
      renderProfile();
      renderMonthLabel();
      renderStats();
      renderCalendar();
      renderDetailTable();

      showToast(`Đã tìm thấy ${employeeData.length} bản ghi cho ${state.currentEmployee.name}`, 'success');
    }
  } catch (error) {
    console.error('Search error:', error);
    showScreen('search');
    $('errorState').style.display = 'block';
    $('errorMessage').textContent = `Lỗi: ${error.message}. Vui lòng liên hệ quản trị viên để được hỗ trợ.`;
    showToast('Lỗi khi tải dữ liệu', 'error');
  } finally {
    state.isLoading = false;
    setSearchLoading(false);
  }
}

function setSearchLoading(loading) {
  const btn = $('searchBtn');
  if (loading) {
    btn.classList.add('loading');
    btn.disabled = true;
  } else {
    btn.classList.remove('loading');
    btn.disabled = false;
  }
}

// ============ Fetch & Parse Google Sheets ============
async function fetchSheetData(sheetName = null) {
  const csvUrl = getSheetCsvUrl(state.sheetUrl, sheetName);
  
  const response = await fetch(csvUrl);
  if (!response.ok) {
    const name = sheetName || "mặc định";
    throw new Error(`Không thể tải dữ liệu (HTTP ${response.status}) cho sheet ${name}.`);
  }

  const csvText = await response.text();
  if (csvText.trim().startsWith('<html') || csvText.includes('Error')) {
    const name = sheetName || "mặc định";
    throw new Error(`Sheet "${name}" không tồn tại hoặc link chưa cấp quyền.`);
  }

  state.rawData = parseCSV(csvText);
  state.lastFetchTime = new Date();

  if (state.rawData.length === 0) {
    throw new Error('Không có dữ liệu hợp lệ.');
  }

  updateDataStatus();
}

function getSheetCsvUrl(url, sheetName) {
  let spreadsheetId = '';

  const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) {
    spreadsheetId = match[1];
  } else if (/^[a-zA-Z0-9-_]{20,}$/.test(url.trim())) {
    spreadsheetId = url.trim();
  } else if (url.includes('pub?') || url.includes('export?')) {
    const pubMatch = url.match(/id=([a-zA-Z0-9-_]+)/) || url.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if(pubMatch) spreadsheetId = pubMatch[1];
  }

  if (!spreadsheetId) {
    return url;
  }

  let baseUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv`;
  if (sheetName) {
    baseUrl += `&sheet=${encodeURIComponent(sheetName)}`;
  } else {
    const gidMatch = url.match(/[#&?]gid=(\d+)/);
    const gid = gidMatch ? gidMatch[1] : '0';
    baseUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${gid}`;
  }
  return baseUrl;
}

function parseCSV(csvText, requireCode = true) {
  const lines = csvText.split('\n').map(l => l.trim()).filter(l => l);
  if (lines.length === 0) return [];

  let headerIndex = 0;
  if (requireCode) {
    // Find the actual header row (handles sheets with extra note/title rows above headers)
    const maxScan = Math.min(lines.length, 10);
    for (let i = 0; i < maxScan; i++) {
      const cols = parseCSVLine(lines[i]).map(h => h.trim());
      if (cols.includes(COL.code)) {
        headerIndex = i;
        break;
      }
    }
  }

  const firstLine = parseCSVLine(lines[headerIndex]).map(h => h.trim());
  let hasHeaders = true;

  // If we don't require employee code (meaning it's config), and the first line contains a URL, it's not a header.
  if (!requireCode && firstLine.some(val => val.includes('http'))) {
    hasHeaders = false;
  }

  const data = [];
  const startIndex = hasHeaders ? headerIndex + 1 : 0;
  const headers = hasHeaders ? firstLine : ['Khu Vực', 'Link Dữ Liệu'];

  for (let i = startIndex; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row = {};

    for (let j = 0; j < headers.length; j++) {
      let h = headers[j] || ('__col_' + j);
      row[h] = (values[j] || '').trim();
    }

    if (!requireCode || row[COL.code]) {
      data.push(row);
    }
  }

  return data;
}

function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const nextChar = line[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        current += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        current += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ',') {
        result.push(current);
        current = '';
      } else {
        current += char;
      }
    }
  }

  result.push(current);
  return result;
}

// ============ Auto-select Month ============
function autoSelectMonth(data) {
  // Find the latest date in the data
  let latestDate = null;

  data.forEach((row) => {
    const dateStr = row[COL.date];
    if (dateStr) {
      const d = parseDate(dateStr);
      if (!isNaN(d) && (!latestDate || d > latestDate)) {
        latestDate = d;
      }
    }
  });

  if (latestDate) {
    state.currentMonth = latestDate.getMonth();
    state.currentYear = latestDate.getFullYear();
  }
}

// ============ Render Profile ============
function renderProfile() {
  const emp = state.currentEmployee;
  if (!emp) return;

  const empName = emp.name || 'Unknown';

  // Avatar - first character of name
  const nameParts = empName.split(' ');
  const initials = nameParts.length >= 2
    ? nameParts[nameParts.length - 2][0] + nameParts[nameParts.length - 1][0]
    : empName.substring(0, 2);
  $('profileAvatar').textContent = initials.toUpperCase();

  $('profileName').textContent = empName;
  $('profileCode').textContent = `Mã CTV: ${emp.code || 'N/A'}`;

  const meta = $('profileMeta');
  meta.innerHTML = '';

  const metaItems = [
    { icon: '🏢', text: emp.department || 'N/A' },
    { icon: '👥', text: emp.team || 'N/A' },
    { icon: '📍', text: emp.location || 'N/A' },
    { icon: '🏷️', text: emp.type || 'N/A' },
    { icon: '🏭', text: emp.vendor || 'N/A' },
  ];

  metaItems.forEach(({ icon, text }) => {
    if (text && text !== 'N/A') {
      const item = document.createElement('div');
      item.className = 'profile-card__meta-item';
      item.innerHTML = `<span class="icon">${icon}</span> ${text}`;
      meta.appendChild(item);
    }
  });
}

// ============ Month Navigation ============
async function changeMonth(delta) {
  state.currentMonth += delta;
  if (state.currentMonth < 0) {
    state.currentMonth = 11;
    state.currentYear--;
  } else if (state.currentMonth > 11) {
    state.currentMonth = 0;
    state.currentYear++;
  }

  renderMonthLabel();
  
  if (state.currentEmployee) {
    try {
      const db = $('dashboard');
      if (db) db.style.opacity = '0.5';
      
      const sheetName = `THÁNG ${state.currentMonth + 1}`;
      await fetchSheetData(sheetName);
      
      const empData = state.rawData.filter(
        (row) => row[COL.code]?.toUpperCase() === state.currentEmployee.code.toUpperCase()
      );
      
      state.employeeData = empData;
      if (empData.length === 0) {
        showToast(`Mã ${state.currentEmployee.code} chưa có dữ liệu trong ${sheetName}`, 'warning');
      } else {
        showToast(`Đã tải dữ liệu ${sheetName}`, 'success');
      }
    } catch(e) {
      state.employeeData = [];
      showToast(e.message, 'error');
    } finally {
      const db = $('dashboard');
      if (db) db.style.opacity = '1';
      renderStats();
      renderCalendar();
      renderDetailTable();
    }
  }
}

function renderMonthLabel() {
  const monthNames = [
    'Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4',
    'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8',
    'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12',
  ];
  $('monthLabel').textContent = `${monthNames[state.currentMonth]} ${state.currentYear}`;
}

// ============ Render Stats ============
function renderStats() {
  const monthData = getMonthData();

  // Days worked
  const daysWorked = monthData.length;
  $('statDaysWorked').textContent = daysWorked;

  // Total hours
  let totalHours = 0;
  monthData.forEach((row) => {
    const hours = parseFloat(row[COL.totalWorkHours]) || 0;
    totalHours += hours;
  });
  $('statTotalHours').textContent = totalHours > 0 ? `${totalHours.toFixed(1)}h` : '0h';

  // Claims needed
  const claims = monthData.filter(
    (row) => row[COL.claimStatus] && row[COL.claimStatus].toLowerCase().includes('claim')
  ).length;
  $('statClaims').textContent = claims;

  // Attendance rate (working days in month excluding weekends)
  const workingDays = getWorkingDaysInMonth(state.currentYear, state.currentMonth);
  const today = new Date();
  const isCurrentMonth = state.currentYear === today.getFullYear() && state.currentMonth === today.getMonth();
  const effectiveDays = isCurrentMonth
    ? getWorkingDaysUntilToday(state.currentYear, state.currentMonth)
    : workingDays;

  const rate = effectiveDays > 0 ? Math.round((daysWorked / effectiveDays) * 100) : 0;
  $('statAttendance').textContent = `${Math.min(rate, 100)}%`;
}


function parseDate(dateStr) {
  if (!dateStr) return new Date(""); // Invalid Date
  dateStr = dateStr.trim();
  // Handle DD/MM/YYYY or DD-MM-YYYY
  let parts = [];
  if (dateStr.includes('/')) {
    parts = dateStr.split('/');
  } else if (dateStr.includes('-')) {
    parts = dateStr.split('-');
  }
  
  if (parts.length === 3) {
    // If it's DD/MM/YYYY (or DD-MM-YYYY)
    if (parts[0].length <= 2 && parts[2].length === 4) {
      // Convert to YYYY-MM-DD for reliable parsing
      return new Date(`${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}T00:00:00`);
    }
  }
  // Fallback to JS default parsing
  return new Date(dateStr.replace(/-/g, '/'));
}

function getMonthData() {
  return state.employeeData.filter((row) => {
    const dateStr = row[COL.date];
    if (!dateStr) return false;
    const d = parseDate(dateStr);
    return d.getMonth() === state.currentMonth && d.getFullYear() === state.currentYear;
  });
}

function getWorkingDaysInMonth(year, month) {
  let count = 0;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= daysInMonth; d++) {
    const day = new Date(year, month, d).getDay();
    if (day !== 0) count++; // Skip Sunday only (Saturday may be working)
  }
  return count;
}

function getWorkingDaysUntilToday(year, month) {
  let count = 0;
  const today = new Date();
  const maxDay = Math.min(today.getDate(), new Date(year, month + 1, 0).getDate());
  for (let d = 1; d <= maxDay; d++) {
    const day = new Date(year, month, d).getDay();
    if (day !== 0) count++;
  }
  return count;
}

// ============ Render Calendar ============
function renderCalendar() {
  const body = $('calendarBody');
  body.innerHTML = '';

  const year = state.currentYear;
  const month = state.currentMonth;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay(); // 0=Sun
  
  // Adjust to Monday-start (0=Mon, 6=Sun)
  const startOffset = firstDay === 0 ? 6 : firstDay - 1;

  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  // Build a map of dates with data
  const dateMap = {};
  state.employeeData.forEach((row) => {
    const dateStr = row[COL.date];
    if (!dateStr) return;
    const d = parseDate(dateStr);
    if (d.getMonth() === month && d.getFullYear() === year) {
      const key = String(d.getDate());
      if (!dateMap[key]) dateMap[key] = [];
      dateMap[key].push(row);
    }
  });

  // Empty cells for offset
  for (let i = 0; i < startOffset; i++) {
    const cell = document.createElement('div');
    cell.className = 'calendar__cell calendar__cell--empty';
    body.appendChild(cell);
  }

  // Day cells
  for (let d = 1; d <= daysInMonth; d++) {
    const cell = document.createElement('div');
    cell.className = 'calendar__cell';

    const dateObj = new Date(year, month, d);
    const dayOfWeek = dateObj.getDay();
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isFuture = dateObj > today;

    // Check if this date has data
    const dayData = dateMap[String(d)];

    if (dateStr === todayStr) {
      cell.classList.add('calendar__cell--today');
    }

    if (dayOfWeek === 0) {
      cell.classList.add('calendar__cell--weekend');
    }

    if (isFuture) {
      cell.classList.add('calendar__cell--future');
    }

    if (dayData && dayData.length > 0) {
      // Check claim status
      const hasClaim = dayData.some(
        (row) => row[COL.claimStatus] && row[COL.claimStatus].toLowerCase().includes('claim')
      );

      if (hasClaim) {
        cell.classList.add('calendar__cell--claim');
      } else {
        cell.classList.add('calendar__cell--worked');
      }

      // Add dot indicator
      const dot = document.createElement('div');
      dot.className = 'calendar__cell-dot';
      cell.appendChild(document.createTextNode(d));
      cell.appendChild(dot);

      // Click handler
      cell.addEventListener('click', () => showDayDetail(d, dayData));
    } else {
      cell.textContent = d;
      if (!isFuture && dayOfWeek !== 0) {
        cell.classList.add('calendar__cell--absent');
      }
    }

    body.appendChild(cell);
  }
}

// ============ Day Detail Popup ============
function showDayDetail(day, dayData) {
  const monthNames = [
    'Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4',
    'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8',
    'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12',
  ];

  $('dayDetailTitle').textContent = `Ngày ${day} ${monthNames[state.currentMonth]} ${state.currentYear}`;

  const content = $('dayDetailContent');
  content.innerHTML = '';

  dayData.forEach((row) => {
    const fields = [
      { label: 'Ca chấm công', value: row[COL.shift] },
      { label: 'Giờ vào thực tế', value: formatTime(row[COL.actualIn]) },
      { label: 'Giờ ra thực tế', value: formatTime(row[COL.actualOut]) },
      { label: 'Giờ vào tính công', value: formatTime(row[COL.calcIn]) },
      { label: 'Giờ ra tính công', value: formatTime(row[COL.calcOut]) },
      { label: 'Tổng giờ làm việc', value: row[COL.totalWorkHours] || '0' },
      { label: 'Hình thức', value: row[COL.attendanceMethod] },
      { label: 'Claim công', value: row[COL.claimStatus] },
      { label: 'CI-CO', value: row[COL.cicoStatus] },
      { label: 'Workstation', value: row[COL.workstation] },
    ];

    fields.forEach(({ label, value }) => {
      if (!value) return;
      const rowEl = document.createElement('div');
      rowEl.className = 'day-detail__row';

      const labelEl = document.createElement('span');
      labelEl.className = 'day-detail__label';
      labelEl.textContent = label;

      const valueEl = document.createElement('span');
      valueEl.className = 'day-detail__value';

      // Color-code certain values
      if (label === 'Claim công' && value.toLowerCase().includes('claim')) {
        valueEl.innerHTML = `<span class="badge badge--warning">${value}</span>`;
      } else if (label === 'CI-CO' && value.includes('Đủ')) {
        valueEl.innerHTML = `<span class="badge badge--success">${value}</span>`;
      } else if (label === 'CI-CO' && value.includes('Thiếu')) {
        valueEl.innerHTML = `<span class="badge badge--danger">${value}</span>`;
      } else {
        valueEl.textContent = value;
      }

      rowEl.appendChild(labelEl);
      rowEl.appendChild(valueEl);
      content.appendChild(rowEl);
    });
  });

  $('dayDetailPopup').classList.add('active');
  $('dayDetailOverlay').classList.add('active');
}

function closeDayDetail() {
  $('dayDetailPopup').classList.remove('active');
  $('dayDetailOverlay').classList.remove('active');
}

// ============ Render Detail Table ============
function renderDetailTable() {
  const tbody = $('detailTableBody');
  tbody.innerHTML = '';

  const monthData = getMonthData();

  // Sort by date descending (newest first)
  monthData.sort((a, b) => {
    const dateA = parseDate((a[COL.date] || ''));
    const dateB = parseDate((b[COL.date] || ''));
    return dateB - dateA;
  });

  if (monthData.length === 0) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="7" style="text-align: center; color: var(--text-tertiary); padding: 32px;">Không có dữ liệu trong tháng này</td>`;
    tbody.appendChild(tr);
    return;
  }

  monthData.forEach((row) => {
    const tr = document.createElement('tr');

    // Date
    const dateStr = row[COL.date];
    const d = parseDate(dateStr);
    const formattedDate = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

    // Day of week
    const dayName = row[COL.dayOfWeek] || getDayName(d.getDay());

    // Time in/out
    const timeIn = formatTime(row[COL.actualIn]);
    const timeOut = formatTime(row[COL.actualOut]);

    // Total hours
    const totalHours = row[COL.totalWorkHours] || '0';

    // Shift
    const shift = row[COL.shift] || '-';

    // Status badge
    let statusBadge = '';
    const claimStatus = row[COL.claimStatus] || '';
    const cicoStatus = row[COL.cicoStatus] || '';

    if (claimStatus.toLowerCase().includes('claim')) {
      statusBadge = `<span class="badge badge--warning">Cần claim</span>`;
    } else if (cicoStatus.includes('Đủ')) {
      statusBadge = `<span class="badge badge--success">Đủ CI-CO</span>`;
    } else if (cicoStatus.includes('Thiếu')) {
      statusBadge = `<span class="badge badge--danger">Thiếu CI-CO</span>`;
    } else {
      statusBadge = `<span class="badge badge--info">OK</span>`;
    }

    tr.innerHTML = `
      <td>${formattedDate}</td>
      <td>${dayName}</td>
      <td>${timeIn}</td>
      <td>${timeOut}</td>
      <td>${totalHours}h</td>
      <td>${shift}</td>
      <td>${statusBadge}</td>
    `;

    tbody.appendChild(tr);
  });
}

// ============ Recent Searches ============
function addRecentSearch(code) {
  state.recentSearches = state.recentSearches.filter((c) => c !== code);
  state.recentSearches.unshift(code);
  state.recentSearches = state.recentSearches.slice(0, 5);
  localStorage.setItem(STORAGE_KEYS.RECENT_SEARCHES, JSON.stringify(state.recentSearches));
  renderRecentSearches();
}

function renderRecentSearches() {
  const container = $('recentSearches');
  if (!container) return;

  if (state.recentSearches.length === 0) {
    container.style.display = 'none';
    return;
  }

  container.style.display = 'flex';
  
  // Remove old tags but keep label
  const tags = container.querySelectorAll('.recent-tag');
  tags.forEach((t) => t.remove());

  state.recentSearches.forEach((code) => {
    const tag = document.createElement('button');
    tag.className = 'recent-tag';
    tag.textContent = code;
    tag.onclick = () => {
      $('searchInput').value = code;
      handleSearch();
    };
    container.appendChild(tag);
  });
}

// ============ Helpers ============
function formatTime(datetimeStr) {
  if (!datetimeStr) return '-';
  
  // Handle "2026-06-06 17:55:48" format
  const parts = datetimeStr.split(' ');
  if (parts.length >= 2) {
    const timeParts = parts[1].split(':');
    if (timeParts.length >= 2) {
      return `${timeParts[0]}:${timeParts[1]}`;
    }
  }

  // Handle time-only format "17:55"
  if (datetimeStr.includes(':') && !datetimeStr.includes('-')) {
    return datetimeStr;
  }

  return datetimeStr;
}

function getDayName(dayIndex) {
  const days = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  return days[dayIndex] || '';
}

// ============ Toast Notifications ============
function showToast(message, type = 'success') {
  const container = $('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;

  const icons = { success: '✅', error: '❌', warning: '⚠️' };
  toast.innerHTML = `
    <span class="toast__icon">${icons[type] || '📢'}</span>
    <span class="toast__message">${message}</span>
  `;

  container.appendChild(toast);

  // Auto-remove
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100px)';
    toast.style.transition = 'all 0.3s ease-out';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// ============ Force Refresh Data ============
async function refreshData() {
  const btn = $('refreshBtn');
  if (btn) btn.classList.add('spinning');

  state.rawData = [];
  state.lastFetchTime = null;

  const code = $('searchInput')?.value.trim();
  if (code && !state.currentEmployee) {
    await handleSearch();
  } else {
    try {
      const sheetName = state.currentEmployee ? `THÁNG ${state.currentMonth + 1}` : null;
      await fetchSheetData(sheetName);
      
      if (state.currentEmployee) {
        state.employeeData = state.rawData.filter(
          (row) => row[COL.code]?.toUpperCase() === state.currentEmployee.code.toUpperCase()
        );
        renderStats();
        renderCalendar();
        renderDetailTable();
      }
      showToast('Dữ liệu đã được làm mới!', 'success');
    } catch (e) {
      showToast(e.message || 'Lỗi khi làm mới dữ liệu', 'error');
    }
  }

  if (btn) btn.classList.remove('spinning');
}

// Silent refresh (no loading indicator, no toast)
async function silentRefresh() {
  if (state.isLoading || !state.sheetUrl) return;

  try {
    const sheetName = state.currentEmployee ? `THÁNG ${state.currentMonth + 1}` : null;
    await fetchSheetData(sheetName);

    // If employee is currently displayed, re-render with fresh data
    if (state.currentEmployee) {
      const code = state.currentEmployee.code;
      state.employeeData = state.rawData.filter(
        (row) => row[COL.code]?.toUpperCase() === code.toUpperCase()
      );
      if (state.employeeData.length > 0) {
        renderStats();
        renderCalendar();
        renderDetailTable();
      }
    }
  } catch {
    // Silent fail
  }
}

function isCacheExpired() {
  if (!state.lastFetchTime) return true;
  return (new Date() - state.lastFetchTime) > CACHE_DURATION_MS;
}

function updateDataStatus() {
  const statusEl = $('dataStatus');
  const textEl = $('dataStatusText');
  if (!statusEl || !textEl) return;

  statusEl.style.display = 'flex';

  const now = state.lastFetchTime;
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  
  // Calculate unique employees
  const uniqueCodes = new Set();
  state.rawData.forEach(row => {
    const code = row[COL.code];
    if (code) uniqueCodes.add(code.toUpperCase());
  });

  textEl.textContent = `Dữ liệu cập nhật lúc ${timeStr} · ${state.rawData.length} bản ghi · ${uniqueCodes.size} nhân sự`;
}

// ============ Announcement ============
function loadAnnouncement() {
  try {
    let raw = localStorage.getItem(STORAGE_KEYS.ANNOUNCEMENT);
    let announcement = null;

    if (raw) {
      announcement = JSON.parse(raw);
    } else {
      // Default system announcement for new features
      announcement = {
        icon: '🚀',
        title: 'Tính năng mới!',
        message: 'Hệ thống đã hỗ trợ tra cứu dữ liệu chấm công của các tháng cũ bằng nút mũi tên (< >). Đồng thời ra mắt chức năng Góp ý ẩn danh ở góc trái màn hình!',
        timestamp: '2026-06-10T00:00:00.000Z'
      };
    }

    if (!announcement || !announcement.message) return;

    // Check if user dismissed this specific announcement
    const dismissedId = sessionStorage.getItem('dismissed_announcement');
    if (dismissedId === announcement.timestamp) return;

    // Check if announcement is not too old (max 30 days)
    const postedDate = new Date(announcement.timestamp);
    const now = new Date();
    const daysDiff = (now - postedDate) / (1000 * 60 * 60 * 24);
    if (daysDiff > 30) return;

    renderAnnouncement(announcement);
  } catch {
    // Ignore invalid data
  }
}

function renderAnnouncement(announcement) {
  const banner = $('announcementBanner');
  if (!banner) return;

  $('announcementIcon').textContent = announcement.icon || '📢';
  $('announcementTitle').textContent = announcement.title || 'Thông báo';
  $('announcementMessage').textContent = announcement.message;

  // Format time
  const postedDate = new Date(announcement.timestamp);
  const timeAgo = getTimeAgo(postedDate);
  $('announcementTime').textContent = timeAgo;

  banner.style.display = 'block';

  // Close button
  $('announcementClose').onclick = () => {
    banner.style.display = 'none';
    sessionStorage.setItem('dismissed_announcement', announcement.timestamp);
  };
}

function getTimeAgo(date) {
  const now = new Date();
  const diffMs = now - date;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'Vừa xong';
  if (diffMins < 60) return `${diffMins} phút trước`;
  if (diffHours < 24) return `${diffHours} giờ trước`;
  if (diffDays === 1) return 'Hôm qua';
  if (diffDays < 7) return `${diffDays} ngày trước`;

  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
}

// ============ Schedule Timeline ============
function updateScheduleTimeline() {
  const now = new Date();
  const hour = now.getHours();

  const point1 = $('schedulePoint1'); // 09:00
  const point2 = $('schedulePoint2'); // 18:00
  const point3 = $('schedulePoint3'); // 00:00
  const lines = document.querySelectorAll('.schedule-line');
  const note = $('scheduleNote');

  if (!point1 || !point2 || !point3) return;

  // Reset all
  [point1, point2, point3].forEach(p => {
    p.classList.remove('active', 'completed', 'upcoming');
  });
  lines.forEach(l => l.classList.remove('completed'));

  // Determine state based on current hour
  // Schedule: 00:00 -> 09:00 -> 18:00 -> 00:00
  if (hour >= 0 && hour < 9) {
    // After 00h, before 9h: 00h completed, waiting for 9h
    point3.classList.add('completed');  // 00:00 done (previous cycle)
    point1.classList.add('active');     // 09:00 is next
    point2.classList.add('upcoming');   // 18:00 upcoming
    note.textContent = `Lần cập nhật tiếp theo: 09:00 sáng hôm nay`;
  } else if (hour >= 9 && hour < 18) {
    // After 9h, before 18h: 9h completed, waiting for 18h
    point1.classList.add('completed');  // 09:00 done
    point2.classList.add('active');     // 18:00 is next
    point3.classList.add('upcoming');   // 00:00 upcoming
    if (lines[0]) lines[0].classList.add('completed');
    note.textContent = `Đã cập nhật lúc 09:00 · Lần tiếp theo: 18:00 chiều nay`;
  } else {
    // After 18h, before 00h: 18h completed, waiting for 00h
    point1.classList.add('completed');  // 09:00 done
    point2.classList.add('completed');  // 18:00 done
    point3.classList.add('active');     // 00:00 is next
    if (lines[0]) lines[0].classList.add('completed');
    if (lines[1]) lines[1].classList.add('completed');
    note.textContent = `Đã cập nhật lúc 09:00 và 18:00 · Lần tiếp theo: 00:00 đêm nay`;
  }
}

// Update schedule display every minute
setInterval(updateScheduleTimeline, 60000);

// ============ Feedback Widget ============
let feedbackRating = 0;

function initFeedback() {
  // FAB toggle
  $('feedbackFab')?.addEventListener('click', toggleFeedbackPanel);
  $('feedbackClose')?.addEventListener('click', closeFeedbackPanel);
  $('feedbackOverlay')?.addEventListener('click', closeFeedbackPanel);

  // CTA tooltip
  $('feedbackCtaClose')?.addEventListener('click', (e) => {
    e.stopPropagation();
    hideFeedbackCta();
  });
  $('feedbackCta')?.addEventListener('click', () => {
    hideFeedbackCta();
    toggleFeedbackPanel();
  });

  // Show CTA after 3s if not dismissed
  if (!sessionStorage.getItem('feedback_cta_dismissed')) {
    setTimeout(() => {
      const cta = $('feedbackCta');
      if (cta) cta.style.display = 'block';
    }, 3000);
  } else {
    const cta = $('feedbackCta');
    if (cta) cta.classList.add('hidden');
  }

  // Star rating
  const stars = document.querySelectorAll('.feedback-star');
  stars.forEach(star => {
    star.addEventListener('click', () => {
      feedbackRating = parseInt(star.dataset.value);
      updateStars(feedbackRating);
    });
    star.addEventListener('mouseenter', () => {
      updateStars(parseInt(star.dataset.value));
    });
  });

  const starsContainer = $('feedbackStars');
  starsContainer?.addEventListener('mouseleave', () => {
    updateStars(feedbackRating);
  });

  renderFeedbackList();
  startFloatingComments();
}

function toggleFeedbackPanel() {
  const panel = $('feedbackPanel');
  const overlay = $('feedbackOverlay');
  const fab = $('feedbackFab');
  panel.classList.toggle('active');
  overlay.classList.toggle('active');
  if (panel.classList.contains('active')) {
    fab.style.display = 'none';
    hideFeedbackCta();
  }
}

function hideFeedbackCta() {
  const cta = $('feedbackCta');
  if (cta) cta.style.display = 'none';
  sessionStorage.setItem('feedback_cta_dismissed', 'true');
}

function closeFeedbackPanel() {
  $('feedbackPanel')?.classList.remove('active');
  $('feedbackOverlay')?.classList.remove('active');
  $('feedbackFab').style.display = 'flex';
}

function updateStars(rating) {
  const stars = document.querySelectorAll('.feedback-star');
  const labels = ['', 'Rất tệ', 'Tạm được', 'Bình thường', 'Tốt', 'Tuyệt vời! ❤️'];
  stars.forEach(star => {
    const val = parseInt(star.dataset.value);
    star.classList.toggle('active', val <= rating);
  });
  const label = $('starsLabel');
  if (label) label.textContent = rating > 0 ? labels[rating] : 'Chọn số sao đánh giá';
}

function submitFeedback() {
  const text = $('feedbackText')?.value.trim();

  if (feedbackRating === 0) {
    showToast('Vui lòng chọn số sao đánh giá', 'warning');
    return;
  }

  if (!text) {
    showToast('Vui lòng nhập nội dung phản hồi', 'warning');
    return;
  }

  // Save feedback
  let feedbacks = [];
  try {
    feedbacks = JSON.parse(localStorage.getItem(STORAGE_KEYS.FEEDBACK) || '[]');
  } catch { feedbacks = []; }

  feedbacks.unshift({
    rating: feedbackRating,
    text: text,
    time: new Date().toISOString(),
  });

  // Keep max 50 feedbacks
  feedbacks = feedbacks.slice(0, 50);
  localStorage.setItem(STORAGE_KEYS.FEEDBACK, JSON.stringify(feedbacks));

  // Reset form
  feedbackRating = 0;
  updateStars(0);
  $('feedbackText').value = '';

  showToast('Đã gửi phản hồi ẩn danh! Cảm ơn bạn ❤️', 'success');
  renderFeedbackList();
  restartFloatingComments();
}

function renderFeedbackList() {
  const container = $('feedbackList');
  if (!container) return;

  let feedbacks = [];
  try {
    feedbacks = JSON.parse(localStorage.getItem(STORAGE_KEYS.FEEDBACK) || '[]');
  } catch { feedbacks = []; }

  if (feedbacks.length === 0) {
    container.innerHTML = '<div class="feedback-empty">✨ Chưa có phản hồi nào. Hãy là người đầu tiên!</div>';
    return;
  }

  container.innerHTML = `<div class="feedback-divider">Phản hồi gần đây (${feedbacks.length})</div>`;

  feedbacks.slice(0, 10).forEach(fb => {
    const stars = '★'.repeat(fb.rating) + '☆'.repeat(5 - fb.rating);
    const time = getTimeAgo(new Date(fb.time));

    const item = document.createElement('div');
    item.className = 'feedback-item';
    item.innerHTML = `
      <div class="feedback-item__header">
        <span class="feedback-item__stars">${stars}</span>
        <span class="feedback-item__time">${time}</span>
      </div>
      <div class="feedback-item__text">${escapeHtml(fb.text)}</div>
    `;
    container.appendChild(item);
  });
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ============ TikTok Floating Comments ============
let floatingIndex = 0;
let floatingTimer = null;

function startFloatingComments() {
  stopFloatingComments();

  let feedbacks = [];
  try {
    feedbacks = JSON.parse(localStorage.getItem(STORAGE_KEYS.FEEDBACK) || '[]');
  } catch { feedbacks = []; }

  if (feedbacks.length === 0) return;

  floatingIndex = 0;

  // Show first one after 2 seconds
  floatingTimer = setTimeout(() => {
    showNextFloating(feedbacks);
  }, 2000);
}

function showNextFloating(feedbacks) {
  if (feedbacks.length === 0) return;

  const container = $('floatingComments');
  if (!container) return;

  // Don't show if feedback panel is open
  const panel = $('feedbackPanel');
  if (panel && panel.classList.contains('active')) {
    floatingTimer = setTimeout(() => showNextFloating(feedbacks), 4000);
    return;
  }

  const fb = feedbacks[floatingIndex % feedbacks.length];
  floatingIndex++;

  // Create bubble
  const bubble = document.createElement('div');
  bubble.className = 'floating-bubble';

  const avatarIcons = ['😊', '👤', '🙂', '😄', '🤗', '😎', '🥳', '💪', '👋', '✌️'];
  const randomIcon = avatarIcons[Math.floor(Math.random() * avatarIcons.length)];

  const stars = '★'.repeat(fb.rating) + '☆'.repeat(5 - fb.rating);
  const timeStr = getTimeAgo(new Date(fb.time));

  bubble.innerHTML = `
    <div class="floating-bubble__avatar">${randomIcon}</div>
    <div class="floating-bubble__content">
      <div class="floating-bubble__stars">${stars}</div>
      <div class="floating-bubble__text">${escapeHtml(fb.text)}</div>
      <div class="floating-bubble__time">${timeStr}</div>
    </div>
  `;

  container.appendChild(bubble);

  // Remove bubble after animation (4s)
  setTimeout(() => {
    bubble.remove();
  }, 4200);

  // Schedule next bubble
  floatingTimer = setTimeout(() => {
    showNextFloating(feedbacks);
  }, 4500);
}

function stopFloatingComments() {
  if (floatingTimer) {
    clearTimeout(floatingTimer);
    floatingTimer = null;
  }
}

// Restart floating when new feedback is submitted
function restartFloatingComments() {
  const container = $('floatingComments');
  if (container) container.innerHTML = '';
  startFloatingComments();
}
