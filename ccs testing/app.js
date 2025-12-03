//Does NOT work with brave browser
//as it may bug the website code leading to glitches 
//like not saving your account after login 
//and not deleting or downloading files before

const API_BASE = location.origin; // assumes backend serves frontend

let token = localStorage.getItem('crystalCloudToken');
if (!token) { window.location.href = 'index.html'; }

// --- NEW: Detect offline/local-mode token ---
const isLocalToken = token && token.startsWith('local:');
const offlineFlag = isLocalToken || !!localStorage.getItem('crystalCloudOffline') || !navigator.onLine;

const statusEl = document.getElementById("status");
const uploadBtn = document.getElementById("uploadBtn");
const fileInput = document.getElementById("fileInput");
const filesTableBody = document.getElementById("filesTableBody");
const exportBtn = document.getElementById("exportBtn");
const searchInput = document.getElementById("searchInput");
const subscriptionBtn = document.getElementById("subscriptionBtn");
const logoutBtn = document.getElementById("logoutBtn");
const userEmailEl = document.getElementById("userEmail");
const userSinceEl = document.getElementById("userSince");
const usageInfoEl = document.getElementById("usageInfo");

if (offlineFlag) {
  // Offline/local-mode: show user info from local token and disable server features
  const localEmail = isLocalToken ? token.slice(6) : (localStorage.getItem('crystalCloudUser') || 'local-user');
  userEmailEl.textContent = 'Logged in (offline) as ' + localEmail;
  const users = JSON.parse(localStorage.getItem('crystalCloudUsers') || '{}');
  if (users[localEmail] && users[localEmail].createdAt) {
    userSinceEl.textContent = 'Member since: ' + new Date(users[localEmail].createdAt).toLocaleString();
  }
  usageInfoEl.textContent = 'Offline mode: server features disabled';

  // Disable actions that require server
  if (uploadBtn) { uploadBtn.disabled = true; uploadBtn.title = 'Disabled in offline mode'; }
  if (exportBtn) { exportBtn.disabled = true; exportBtn.title = 'Disabled in offline mode'; }
  if (subscriptionBtn) { subscriptionBtn.disabled = true; subscriptionBtn.title = 'Disabled in offline mode'; }
  // Provide graceful handlers for buttons still present
  if (subscriptionBtn) subscriptionBtn.addEventListener('click', () => alert('Subscription requires network. Please connect to the internet.'));
  if (exportBtn) exportBtn.addEventListener('click', () => alert('Export requires network. Please connect to the internet.'));
  if (uploadBtn) uploadBtn.addEventListener('click', () => alert('Upload requires network. Please connect to the internet.'));

  // Show files table message (no server files available in offline mode)
  filesTableBody.innerHTML = `<tr><td colspan="5" class="muted">Offline mode: server files unavailable. Upload/download disabled.</td></tr>`;
} else {
  // Online mode: proceed with existing initialization
  async function api(path, opts = {}) {
    opts.headers = opts.headers || {};
    opts.headers['Authorization'] = 'Bearer ' + token;
    const res = await fetch(API_BASE + path, opts);
    if (res.status === 401) { logout(); throw new Error('Unauthorized'); }
    return res;
  }

  async function init() {
    try {
      const res = await api('/api/me');
      if (!res.ok) { logout(); return; }
      const me = await res.json();
      userEmailEl.textContent = 'Logged in as ' + me.email;
      userSinceEl.textContent = 'Member since: ' + new Date(me.createdAt).toLocaleString();
      await loadFiles();
      await updateUsage();
    } catch (err) {
      console.error(err);
      alert('Initialization error. Please login again.');
      logout();
    }
  }

  async function loadFiles(query = '') {
    const res = await api('/api/files');
    if (!res.ok) { filesTableBody.innerHTML = '<tr><td colspan="5" class="muted">Error loading files</td></tr>'; return; }
    const data = await res.json();
    allFiles = data.sort((a,b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
    let files = allFiles;
    if (query) files = files.filter(f => f.name.toLowerCase().includes(query.toLowerCase()));
    if (!files.length) {
      filesTableBody.innerHTML = `<tr><td colspan="5" class="muted">${query ? 'No files match your search.' : 'No files uploaded yet.'}</td></tr>`;
      return;
    }
    filesTableBody.innerHTML = '';
    for (const f of files) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${escapeHtml(f.name)}</td>
        <td>${(f.size/1024).toFixed(2)} KB</td>
        <td>${f.type || '—'}</td>
        <td>${new Date(f.uploadedAt).toLocaleString()}</td>
        <td style="text-align:right"></td>
      `;
      const actionsTd = tr.querySelector('td:last-child');
      const viewBtn = document.createElement('button'); viewBtn.textContent = 'preview'; viewBtn.className='btn'; viewBtn.style.marginRight='8px';
      viewBtn.addEventListener('click', () => showDemoModal(f));
      const dlBtn = document.createElement('button'); dlBtn.textContent = 'Download'; dlBtn.className='btn'; dlBtn.style.marginRight='8px';
      dlBtn.addEventListener('click', () => { window.location.href = API_BASE + '/api/files/' + f.id + '/download?token=' + token; });
      const delBtn = document.createElement('button'); delBtn.textContent = 'Delete'; delBtn.className='btn btn-danger';
      delBtn.addEventListener('click', async () => {
        if (!confirm('Delete this file?')) return;
        const r = await api('/api/files/' + f.id, { method: 'DELETE' });
        if (r.ok) { await loadFiles(searchInput.value); await updateUsage(); } else alert('Delete failed');
      });
      actionsTd.appendChild(viewBtn); actionsTd.appendChild(dlBtn); actionsTd.appendChild(delBtn);
      filesTableBody.appendChild(tr);
    }
  }

  searchInput && searchInput.addEventListener('input', () => loadFiles(searchInput.value));

  uploadBtn && uploadBtn.addEventListener('click', async () => {
    const files = fileInput.files;
    if (!files || files.length === 0) { alert('Select files first'); return; }
    statusEl.textContent = 'Uploading...';
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    const res = await fetch(API_BASE + '/api/upload', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token },
      body: fd
    });
    if (!res.ok) { alert('Upload failed'); statusEl.textContent=''; return; }
    await loadFiles();
    await updateUsage();
    statusEl.textContent = 'Uploaded!';
    setTimeout(()=>statusEl.textContent='', 1500);
    fileInput.value = '';
  });

  exportBtn && exportBtn.addEventListener('click', async () => {
    const res = await api('/api/export');
    if (!res.ok) { alert('Export failed'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'export.zip'; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  });

  subscriptionBtn && subscriptionBtn.addEventListener('click', () => {
    window.location.href = 'subscription.html';
  });

  logoutBtn && logoutBtn.addEventListener('click', () => logout());

  async function updateUsage() {
    try {
      const res = await api('/api/usage');
      if (!res.ok) return;
      const data = await res.json();
      usageInfoEl.textContent = `Storage used: ${(data.bytes/1024/1024).toFixed(2)} MB — Price: $${(data.pricePerGB).toFixed(2)}/GB`;
    } catch (err) {
      console.error(err);
    }
  }

  function logout() {
    localStorage.removeItem('crystalCloudToken');
    window.location.href = 'index.html';
  }

  // preview modal helpers (re-uses previous demo modal elements)
  const demoModal = document.getElementById("demoModal");
  const demoFileNameEl = document.getElementById("demoFileName");
  const demoContentEl = document.getElementById("demoContent");

  function showDemoModal(file) {
    demoFileNameEl.textContent = file.name;
    renderFileDemoFromServer(file);
    demoModal.style.display = "block";
  }

  function closeDemoModal() {
    demoModal.style.display = "none";
    demoContentEl.innerHTML = "";
  }

  if (demoModal) {
    demoModal.addEventListener("click", (e) => { if (e.target === demoModal) closeDemoModal(); });
    window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDemoModal(); });
  }

  // fetch file content as blob for preview
  async function renderFileDemoFromServer(file) {
    demoContentEl.innerHTML = '';
    try {
      const res = await api('/api/files/' + file.id + '/download?preview=true', { method: 'GET' });
      if (!res.ok) { demoContentEl.innerHTML = '<p class="muted">Preview not available</p>'; return; }
      const blob = await res.blob();
      const mimeType = (file.type || '').toLowerCase();
      const url = URL.createObjectURL(blob);
      if (mimeType.startsWith('image/')) {
        const img = document.createElement('img'); img.src=url; img.style.maxWidth='100%'; img.style.maxHeight='50vh'; demoContentEl.appendChild(img);
      } else if (mimeType.startsWith('text/') || mimeType === 'application/json') {
        const text = await blob.text();
        const pre = document.createElement('pre'); pre.textContent = text.substring(0,1000) + (text.length>1000 ? '...\n\n[Content truncated]' : '');
        pre.style.maxHeight='60vh'; pre.style.overflowY='auto'; demoContentEl.appendChild(pre);
      } else if (mimeType.startsWith('video/')) {
        const video = document.createElement('video'); video.src=url; video.controls=true; video.style.maxWidth='100%'; video.style.maxHeight='60vh'; demoContentEl.appendChild(video);
      } else if (mimeType.startsWith('audio/')) {
        const audio = document.createElement('audio'); audio.src=url; audio.controls=true; demoContentEl.appendChild(audio);
      } else if (mimeType === 'application/pdf') {
        const iframe = document.createElement('iframe'); iframe.src = url; iframe.style.width='100%'; iframe.style.height='60vh'; iframe.frameBorder=0; demoContentEl.appendChild(iframe);
        demoContentEl.insertAdjacentHTML('beforeend', '<p class="muted">Note: PDFs may not display in all browsers.</p>');
      } else {
        demoContentEl.innerHTML = `<p class="muted">Unsupported preview. Use Download to get the file.</p>`;
      }
    } catch (err) {
      console.error(err);
      demoContentEl.innerHTML = '<p class="muted">Error loading preview.</p>';
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, ch => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;" }[ch]));
  }

  // start init
  init();
}