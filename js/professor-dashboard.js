const periodLabels = { midterms: 'Midterms', finals: 'Finals' };
const nextComponentIndex = { midterms: 0, finals: 0 };
const professorTabs = {
    standing: 'standingSection',
    templates: 'templatesSection',
    archive: 'tab-content-archive',
};

let enrolledTemplates = [];
let displayedClassCodeId;
let templatesLoaded = false;
let templatesRequest;
let semesterArchive;
let professorDashboardReady = false;
let activeProfessorTab;
let standingCourses = [];
let standingGradeScale = [];
let activeStandingFilter = 'all';
let standingsRequest;
let standingsRevision = 0;
let loadedStandingsRevision = -1;
let editingTemplateId = 0;
let routedTemplateId = null;
let editorRevision = 0;
let loadingTemplate = false;
const savingTemplateIds = new Set();
let standingDialogPreviousOverflow = null;
let initialTemplate = null;
let initialLockedComponents = {};

document.addEventListener("DOMContentLoaded", bootstrapProfessorDashboard);
window.addEventListener('popstate', () => switchProfessorTab(professorTabFromLocation(), false));

function professorTabFromLocation() {
    const tab = window.location.hash.slice(1);
    if (Object.hasOwn(professorTabs, tab)) return tab;
    const params = new URLSearchParams(window.location.search);
    return ['edit', 'error', 'template'].some(key => params.has(key)) ? 'templates' : 'standing';
}

async function bootstrapProfessorDashboard() {
    switchProfessorTab(professorTabFromLocation(), false);
    try {
        const session = await ProtectedPage.requireSession();
        if (!session) return;

        const displayName = session.user.fullName || session.user.email;
        document.getElementById('userInitial').textContent = displayName.charAt(0).toUpperCase();
        document.getElementById('userNameDisplay').textContent = displayName;
        const dateText = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        document.getElementById('standingDate').textContent = dateText;
        document.getElementById('templatesDate').textContent = dateText;

        semesterArchive = initializeSemesterArchive('professor', async () => {
            invalidateStandings();
            await loadProfessorTemplates({ force: true });
            if (routedTemplateId > 0 && !enrolledTemplates.some(template => Number(template.id) === routedTemplateId)) {
                replaceTemplateRoute(0);
                await openProfessorTemplate(0, { updateHistory: false });
            }
            if (activeProfessorTab === 'standing') await refreshStandings();
        }, async () => {
            await loadProfessorTemplates({ force: true });
            return enrolledTemplates;
        });
        initProfessorDashboard();
        professorDashboardReady = true;
        switchProfessorTab(professorTabFromLocation(), false);
    } catch (error) {
        handleProfessorLoadError(error);
    }
}

async function loadProfessorTemplates({ force = false } = {}) {
    if (force) templatesLoaded = false;
    else if (templatesRequest) return templatesRequest.promise;
    else if (templatesLoaded) return;

    const request = { confirmedTemplates: new Map() };
    request.promise = API.get('/templates').then(data => {
        if (!Array.isArray(data.templates)) throw new Error('Invalid course template data.');
        if (templatesRequest !== request) return;
        enrolledTemplates = data.templates;
        for (const template of request.confirmedTemplates.values()) upsertPublishedTemplate(template);
        templatesLoaded = true;
        renderTemplatesList();
    });
    templatesRequest = request;
    try {
        await request.promise;
    } finally {
        if (templatesRequest === request) templatesRequest = undefined;
    }
}

function initProfessorDashboard() {
    initializeClassStanding();
    window.initializeAttendanceImport();
    initializeStandingDialogScrollLock();
    showProfessorFlash();

    for (const id of ['publishedTemplatesList', 'cancelEditingLink']) {
        const element = document.getElementById(id);
        if (element) element.addEventListener('click', followTemplateLink);
    }
    const logoutButton = document.getElementById('logoutBtn');
    if (logoutButton) logoutButton.addEventListener('click', ProtectedPage.logout);
    setInterval(refreshStandings, 15000);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refreshStandings();
    });
}

function handleProfessorLoadError(error) {
    if (error.status === 401) window.location.replace('index.html');
    else showProfessorAlert(error.message);
}

function initializeStandingDialogScrollLock() {
    const dialog = document.getElementById('standingDialog');
    if (!dialog) return;
    dialog.addEventListener('close', () => setStandingDialogScrollLock(false));
}

function setStandingDialogScrollLock(locked) {
    if (locked) {
        if (standingDialogPreviousOverflow !== null) return;
        standingDialogPreviousOverflow = {
            html: document.documentElement.style.overflow,
            body: document.body.style.overflow
        };
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        return;
    }

    if (standingDialogPreviousOverflow === null) return;
    document.documentElement.style.overflow = standingDialogPreviousOverflow.html;
    document.body.style.overflow = standingDialogPreviousOverflow.body;
    standingDialogPreviousOverflow = null;
}

function showProfessorAlert(message, type = 'error') {
    const container = document.getElementById('professorAlerts');
    if (!container) return;

    const alert = document.createElement('p');
    alert.setAttribute('role', type === 'error' ? 'alert' : 'status');
    alert.className = type === 'error'
        ? 'w-fit max-w-full bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-2xl text-sm shadow-lg'
        : 'w-fit max-w-full bg-emerald-50 border border-emerald-200 text-emerald-800 p-4 rounded-2xl text-sm shadow-lg';
    alert.textContent = message;
    container.appendChild(alert);

    window.setTimeout(() => alert.remove(), 5000);
}

function showProfessorFlash() {
    const params = new URLSearchParams(window.location.search);

    if (params.get('error')) {
        showProfessorAlert(params.get('error'), 'error');
    } else if (params.get('template') === 'success') {
        const code = params.get('code') ? ` Class Sync Code: ${params.get('code')}` : '';
        showProfessorAlert(`Syllabus template published and saved to database!${code} Share this code with your students.`, 'success');
    } else if (params.get('template') === 'updated') {
        showProfessorAlert('Template updated. Enrolled students will see the changes when they reload their dashboard.', 'success');
    }

    if (['error', 'template', 'code'].some(key => params.has(key))) {
        const url = new URL(window.location.href);
        url.hash = professorTabFromLocation();
        ['error', 'template', 'code'].forEach(key => url.searchParams.delete(key));
        window.history.replaceState({}, '', url);
    }
}

function switchProfessorTab(tab, updateHistory = true) {
    if (!Object.hasOwn(professorTabs, tab)) return;
    const enteredTab = activeProfessorTab !== tab;
    activeProfessorTab = tab;
    document.getElementById('standingRefreshStatus').hidden = tab !== 'standing';

    Object.entries(professorTabs).forEach(([name, section]) => {
        const active = name === tab;
        document.getElementById(section).classList.toggle('hidden', !active);
        const desktopButton = document.getElementById(`nav-${name}`);
        const mobileButton = document.getElementById(`mobile-${name}`);
        mobileButton.className =
            `flex-1 rounded-xl px-3 py-2 text-xs font-bold ${active ? 'bg-maroon-900 text-white' : 'bg-stone-200 text-stone-700'}`;
        desktopButton.setAttribute('aria-current', active ? 'location' : 'false');
        mobileButton.setAttribute('aria-current', active ? 'location' : 'false');
    });

    if (updateHistory && window.location.hash !== `#${tab}`) {
        window.history.pushState({}, document.title, `#${tab}`);
    }

    if (!professorDashboardReady) return;
    if (tab === 'archive') semesterArchive.show();
    else semesterArchive.hide();

    if (tab === 'standing') refreshStandings();
    if (tab === 'templates') {
        loadProfessorTemplates({ force: enteredTab && templatesLoaded }).catch(handleProfessorLoadError);
        openProfessorTemplate(templateIdFromLocation(), { updateHistory: false });
    }
}

function templateIdFromLocation() {
    const id = Number(new URLSearchParams(window.location.search).get('edit'));
    return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

function templateUrl(templateId) {
    const url = new URL(window.location.href);
    url.hash = 'templates';
    if (templateId) url.searchParams.set('edit', templateId);
    else url.searchParams.delete('edit');
    return url;
}

function replaceTemplateRoute(templateId) {
    const url = templateUrl(templateId);
    url.hash = window.location.hash;
    window.history.replaceState({}, '', url);
}

function followTemplateLink(event) {
    const link = event.target.closest('a');
    if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openProfessorTemplate(Number(link.dataset.templateId) || 0);
}

function syncTemplateEditorControls() {
    const saving = savingTemplateIds.has(editingTemplateId);
    const form = document.getElementById('publishTemplateForm');
    form.inert = loadingTemplate || saving;
    form.setAttribute('aria-busy', String(form.inert));
    document.querySelector('button[name="btnPublishTemplate"]').disabled = form.inert;
    document.getElementById('publishTemplateButtonText').textContent = editingTemplateId
        ? (saving ? 'Saving…' : 'Save Changes')
        : (saving ? 'Publishing…' : 'Save & Generate Code');
}

async function openProfessorTemplate(templateId, { updateHistory = true } = {}) {
    if (updateHistory) {
        const url = templateUrl(templateId);
        if (url.href !== window.location.href) window.history.pushState({}, '', url);
    }
    if (routedTemplateId === templateId) return;
    routedTemplateId = templateId;
    const revision = ++editorRevision;
    initialTemplate = null;
    initialLockedComponents = {};
    renderTemplateForm(null, {});
    loadingTemplate = Boolean(templateId);
    syncTemplateEditorControls();
    if (!templateId) return;
    document.getElementById('templateEditorTitle').textContent = 'Loading course template…';

    try {
        const detail = await API.get(`/templates/${templateId}`);
        if (revision !== editorRevision) return;
        if (Number(detail.template?.id) !== templateId) throw new Error('Invalid course template details.');
        initialTemplate = detail.template;
        initialLockedComponents = detail.lockedComponents || {};
        cachePublishedTemplate(initialTemplate);
        renderTemplateForm(initialTemplate, initialLockedComponents);
    } catch (error) {
        if (revision !== editorRevision) return;
        replaceTemplateRoute(0);
        routedTemplateId = 0;
        renderTemplateForm(null, {});
        handleProfessorLoadError(error);
    } finally {
        if (revision === editorRevision) {
            loadingTemplate = false;
            syncTemplateEditorControls();
        }
    }
    if (updateHistory && revision === editorRevision && activeProfessorTab === 'templates' && editingTemplateId === templateId) {
        const title = document.getElementById('templateEditorTitle');
        title.focus({ preventScroll: true });
        title.scrollIntoView({ block: 'center' });
    }
}

function renderTemplateForm(template, lockedComponents) {
    editingTemplateId = template ? Number(template.id) : 0;

    document.getElementById('templateIdInput').value = String(editingTemplateId);
    document.getElementById('templateEditorTitle').textContent = template
        ? `Editing ${template.code} · ${template.title}`
        : 'Create a new course template';
    document.getElementById('courseCodeInput').value = template ? template.code : '';
    document.getElementById('courseTitleInput').value = template ? template.title : '';
    document.getElementById('courseUnitInput').value = template ? Number(template.units).toFixed(1) : '';

    const note = document.getElementById('editingTemplateNote');
    const cancelLink = document.getElementById('cancelEditingLink');
    if (template) {
        note.textContent = `Changes apply to all enrolled students. Existing scores stay attached; scored components cannot be removed.`;
        note.classList.remove('hidden');
        cancelLink.classList.remove('hidden');
    } else {
        note.textContent = '';
        note.classList.add('hidden');
        cancelLink.classList.add('hidden');
    }

    Object.keys(periodLabels).forEach(period => {
        const container = document.getElementById(`componentContainer-${period}`);
        container.innerHTML = '';
        nextComponentIndex[period] = 0;

        const components = template
            ? template.components.filter(component => component.period === period)
            : [];

        if (components.length === 0) {
            appendComponentRow(period);
        } else {
            components.forEach(component => {
                const locked = Array.isArray(lockedComponents[period]) &&
                    lockedComponents[period].includes(Number(component.database_id));
                appendComponentRow(period, component, locked);
            });
        }
    });

    calculateTotalWeight();
    const activeTemplate = template || enrolledTemplates[0] || null;
    renderActiveClassCode(activeTemplate);
}

function resetTemplateForm() {
    if (loadingTemplate || savingTemplateIds.has(editingTemplateId)) return;
    const templateToRestore = editingTemplateId > 0 ? initialTemplate : null;
    renderTemplateForm(templateToRestore, templateToRestore ? initialLockedComponents : {});
}

function appendComponentRow(period, component = null, locked = false) {
    const container = document.getElementById(`componentContainer-${period}`);
    const index = nextComponentIndex[period]++;
    const row = document.getElementById('componentRowTemplate').content.firstElementChild.cloneNode(true);

    const idInput = row.querySelector('.comp-id');
    idInput.name = `components[${period}][${index}][id]`;
    idInput.value = component ? String(component.database_id) : '';

    const nameInput = row.querySelector('.comp-name');
    nameInput.name = `components[${period}][${index}][name]`;
    nameInput.value = component ? component.name : '';

    const examInput = row.querySelector('.comp-exam');
    examInput.name = `components[${period}][${index}][is_exam]`;
    examInput.checked = Boolean(component?.is_exam);
    const attendanceInput = row.querySelector('.comp-attendance');
    attendanceInput.checked = Boolean(component?.is_attendance);
    examInput.addEventListener('change', () => limitComponentType(examInput, attendanceInput, '.comp-exam'));
    attendanceInput.addEventListener('change', () => limitComponentType(attendanceInput, examInput, '.comp-attendance'));

    const weightInput = row.querySelector('.comp-weight');
    weightInput.name = `components[${period}][${index}][weight]`;
    weightInput.value = component ? String(component.weight) : '';

    const removeButton = row.querySelector('.remove-component');
    if (locked) {
        removeButton.disabled = true;
        removeButton.title = 'This component has saved scores.';
    }

    container.appendChild(row);
    calculateTotalWeight();
}

function addComponentRow(period) {
    appendComponentRow(period);
}

function limitComponentType(input, opposite, selector) {
    if (input.checked) {
        opposite.checked = false;
        input.closest('.period-components').querySelectorAll(selector).forEach(other => {
            if (other !== input) other.checked = false;
        });
    }
}

function removeRow(button) {
    button.closest('.component-row').remove();
    calculateTotalWeight();
}

function calculateTotalWeight() {
    let valid = true;
    const totals = {};
    Object.keys(periodLabels).forEach(period => {
        const inputs = document.querySelectorAll(`#componentContainer-${period} .comp-weight`);
        const total = [...inputs].reduce((sum, input) => sum + (Number(input.value) || 0), 0);
        const badge = document.getElementById(`weightTotalBadge-${period}`);
        const periodValid = total === 100;
        totals[period] = total;
        badge.textContent = `${total}% / 100%`;
        badge.className = `rounded-full px-2 py-1 text-[8px] font-bold ${periodValid ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`;
        badge.setAttribute('aria-label', `${periodLabels[period]} weights total ${total} percent${periodValid ? ', valid' : ', must total 100 percent'}`);
        if (!periodValid) valid = false;
    });

    const progress = document.getElementById('overallWeightProgress');
    const status = document.getElementById('overallWeightStatus');
    const completePeriods = Object.values(totals).filter(total => total === 100).length;
    const progressPercent = (Math.min(100, totals.midterms) + Math.min(100, totals.finals)) / 2;
    progress.style.width = `${progressPercent}%`;
    status.textContent = valid
        ? '100% / 100% (Valid)'
        : `${completePeriods} / 2 periods complete`;
    status.className = `font-bold ${valid ? 'text-emerald-700' : 'text-rose-700'}`;
    return valid;
}

function collectDraftComponents() {
    const components = { midterms: [], finals: [] };
    document.querySelectorAll('.period-components').forEach(section => {
        const period = section.dataset.period;
        section.querySelectorAll('.component-row').forEach(row => {
            components[period].push({
                id: row.querySelector('.comp-id').value,
                name: row.querySelector('.comp-name').value,
                weight: row.querySelector('.comp-weight').value,
                is_exam: row.querySelector('.comp-exam').checked ? '1' : '0',
                is_attendance: row.querySelector('.comp-attendance').checked
            });
        });
    });
    return components;
}

function validatePublishForm(event) {
    event.preventDefault();
    if (loadingTemplate || savingTemplateIds.has(editingTemplateId)) return false;

    if (!calculateTotalWeight()) {
        showProfessorAlert('Midterms and Finals must each total 100%.');
        return false;
    }
    for (const section of document.querySelectorAll('.period-components')) {
        if (section.querySelectorAll('.comp-exam:checked').length > 1) {
            showProfessorAlert('Each period can have at most one checked exam.');
            return false;
        }
        if (section.querySelectorAll('.comp-attendance:checked').length > 1) {
            showProfessorAlert('Each period can have at most one Attendance component.');
            return false;
        }
    }

    submitTemplateForm();
    return false;
}

async function submitTemplateForm() {
    const templateId = editingTemplateId;
    const revision = editorRevision;
    const payload = {
        courseCode: document.getElementById('courseCodeInput').value,
        courseTitle: document.getElementById('courseTitleInput').value,
        courseUnit: document.getElementById('courseUnitInput').value,
        components: collectDraftComponents()
    };

    savingTemplateIds.add(templateId);
    syncTemplateEditorControls();
    try {
        const data = templateId
            ? await API.put(`/templates/${templateId}`, payload)
            : await API.post('/templates', payload);
        invalidateStandings();
        const savedTemplate = data.template;
        if (!savedTemplate?.id || Number(savedTemplate.id) !== Number(templateId || data.templateId)) {
            throw new Error('Template saved. Reload the page to see the latest details.');
        }
        cachePublishedTemplate(savedTemplate);
        if (revision === editorRevision) {
            initialTemplate = templateId ? savedTemplate : null;
            initialLockedComponents = templateId ? data.lockedComponents || {} : {};
            renderTemplateForm(initialTemplate, initialLockedComponents);
            renderActiveClassCode(savedTemplate);
        }
        showProfessorAlert(
            templateId
                ? `${savedTemplate.code} was updated successfully. Students will see the changes when they reload their dashboard.`
                : `Template published successfully. Class Sync Code: ${savedTemplate.classCode}. Share this code with your students.`,
            'success'
        );
    } catch (error) {
        handleProfessorLoadError(error);
    } finally {
        savingTemplateIds.delete(templateId);
        syncTemplateEditorControls();
    }
}

function cachePublishedTemplate(template) {
    templatesRequest?.confirmedTemplates.set(Number(template.id), template);
    upsertPublishedTemplate(template);
    renderTemplatesList();
}

function upsertPublishedTemplate(template) {
    const index = enrolledTemplates.findIndex(item => Number(item.id) === Number(template.id));
    if (index < 0) enrolledTemplates.unshift(template);
    else enrolledTemplates[index] = template;
}

function renderTemplatesList() {
    const container = document.getElementById('publishedTemplatesList');
    container.innerHTML = '';
    document.getElementById('templateCountBadge').textContent =
        `${enrolledTemplates.length} ${enrolledTemplates.length === 1 ? 'template' : 'templates'}`;

    if (enrolledTemplates.length === 0) {
        container.innerHTML = '<p class="rounded-lg border border-dashed border-stone-300 bg-white p-3 text-[8px] italic text-stone-400">No published course templates yet.</p>';
        renderActiveClassCode(null);
        return;
    }

    enrolledTemplates.forEach(tpl => {
        const card = document.createElement('div');
        const enrollmentCount = tpl.enrollmentCount ?? 0;
        card.className = 'rounded-lg border border-stone-200 bg-white px-2.5 py-2 shadow-sm';

        card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
                <p class="min-w-0 break-words text-[9px] font-extrabold leading-relaxed text-slate-800">${escapeHtml(tpl.code)} · ${escapeHtml(tpl.title)}</p>
                <div class="flex shrink-0 items-center gap-1">
                    <button type="button" onclick="showTemplateDetails(${Number(tpl.id)})" class="rounded-md border border-stone-200 px-2 py-1 text-[7px] font-bold text-stone-600 hover:bg-stone-50">View Details</button>
                    <button type="button" onclick="selectTemplateCode(${Number(tpl.id)})" class="rounded-md border border-stone-200 px-2 py-1 text-[7px] font-bold text-stone-600 hover:bg-stone-50">View Code</button>
                    <a href="professor_dashboard.html?edit=${Number(tpl.id)}#templates" data-template-id="${Number(tpl.id)}" class="rounded-md bg-maroon-50 px-2 py-1 text-[7px] font-bold text-maroon-900 hover:bg-maroon-100">Edit</a>
                    <button type="button" onclick="removeTemplate(${Number(tpl.id)})" aria-label="Delete ${escapeHtml(tpl.code)} template" class="flex h-6 w-6 items-center justify-center rounded-md text-stone-400 hover:bg-rose-50 hover:text-rose-600"><i class="fa-solid fa-trash-can"></i></button>
                </div>
            </div>
            <div class="mt-1 flex items-center justify-between gap-2">
                <span class="min-w-0 truncate text-[8px] text-stone-500">${Number(tpl.units).toFixed(1)} units · ${enrollmentCount} enrolled</span>
                <span title="Class code: ${escapeHtml(tpl.classCode)}" class="max-w-[55%] shrink-0 truncate font-mono text-[8px] font-extrabold tracking-wider text-maroon-900">${escapeHtml(tpl.classCode)}</span>
            </div>
        `;
        container.appendChild(card);
    });

    const activeTemplate = enrolledTemplates.find(template => Number(template.id) === displayedClassCodeId) ||
        enrolledTemplates.find(template => Number(template.id) === editingTemplateId) || enrolledTemplates[0];
    renderActiveClassCode(activeTemplate);
}

function renderActiveClassCode(template) {
    displayedClassCodeId = template ? Number(template.id) : undefined;
    const courseLabel = document.getElementById('classCodeCourseLabel');
    const codeDisplay = document.getElementById('classCodeDisplay');
    const copyButton = document.getElementById('copyClassCodeButton');
    const enrollmentCount = document.getElementById('classCodeEnrollmentCount');
    const syncStatus = document.getElementById('classCodeSyncStatus');
    document.getElementById('classCodeCopyStatus').textContent = '';

    if (!template) {
        courseLabel.textContent = 'New class template';
        codeDisplay.textContent = '—';
        codeDisplay.dataset.code = '';
        copyButton.disabled = true;
        enrollmentCount.textContent = '—';
        syncStatus.textContent = 'Not published';
        syncStatus.className = 'rounded-full bg-stone-100 px-2 py-1 font-bold text-stone-500';
        return;
    }

    courseLabel.textContent = `${template.code} Class Code`;
    codeDisplay.textContent = template.classCode || '—';
    codeDisplay.dataset.code = template.classCode || '';
    copyButton.disabled = !template.classCode;
    enrollmentCount.textContent = String(template.enrollmentCount ?? 0);
    syncStatus.textContent = template.classCode ? 'Published' : 'Not published';
    syncStatus.className = template.classCode
        ? 'rounded-full bg-emerald-50 px-2 py-1 font-bold text-emerald-700'
        : 'rounded-full bg-stone-100 px-2 py-1 font-bold text-stone-500';
}

function selectTemplateCode(templateId) {
    const template = enrolledTemplates.find(item => Number(item.id) === templateId);
    if (template) renderActiveClassCode(template);
}

async function showTemplateDetails(templateId) {
    const dialog = document.getElementById('templateDetailsDialog');
    const content = document.getElementById('templateDetailsContent');
    if (!dialog || !content) return;

    content.innerHTML = '<p class="py-8 text-center text-xs text-stone-500">Loading course details…</p>';
    dialog.showModal();

    let detail;
    try {
        detail = await API.get(`/templates/${templateId}`);
    } catch (error) {
        content.innerHTML = `<p class="rounded-lg bg-rose-50 p-4 text-xs text-rose-700">${escapeHtml(error.message || 'Could not load course details.')}</p>`;
        return;
    }

    const template = detail.template;
    if (!template || Number(template.id) !== templateId) {
        content.innerHTML = '<p class="rounded-lg bg-rose-50 p-4 text-xs text-rose-700">Course details were incomplete.</p>';
        return;
    }

    document.getElementById('templateDetailsTitle').textContent =
        `${template.code} · ${template.title}`;
    const students = Array.isArray(detail.students) ? detail.students : [];
    const componentGroups = { midterms: [], finals: [] };
    for (const component of template.components || []) {
        if (componentGroups[component.period]) componentGroups[component.period].push(component);
    }

    const periodMarkup = Object.entries(componentGroups).map(([period, components]) => `
        <section class="rounded-xl border border-stone-200 bg-[#fbfaf8] p-3">
            <div class="mb-2 flex items-center justify-between">
                <h3 class="text-xs font-extrabold text-slate-800">${periodLabels[period]}</h3>
                <span class="text-[10px] font-bold text-stone-500">${components.reduce((total, component) => total + Number(component.weight), 0)}% total</span>
            </div>
            <div class="space-y-2">
                ${components.length ? components.map(component => `
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-stone-100 bg-white px-3 py-2">
                        <div class="min-w-0">
                            <p class="truncate text-[11px] font-bold text-slate-800">${escapeHtml(component.name)}</p>
                            <p class="mt-0.5 text-[9px] text-stone-500">${component.is_exam ? 'Exam' : component.is_attendance ? 'Attendance' : 'Coursework'}${component.is_professor_managed ? ' · Professor managed' : ''}</p>
                        </div>
                        <strong class="shrink-0 text-xs text-maroon-900">${Number(component.weight)}%</strong>
                    </div>
                `).join('') : '<p class="text-[10px] italic text-stone-500">No components configured.</p>'}
            </div>
        </section>
    `).join('');

    const studentMarkup = students.length
        ? students.map(student => `
            <li class="flex items-center justify-between gap-3 border-b border-stone-100 px-3 py-2 last:border-0">
                <div class="min-w-0">
                    <p class="truncate text-[11px] font-bold text-slate-800">${escapeHtml(student.student)}</p>
                    <p class="truncate text-[9px] text-stone-500">${escapeHtml(student.email)}</p>
                </div>
                <span class="shrink-0 rounded-full bg-stone-100 px-2 py-1 text-[9px] font-bold text-stone-600">${escapeHtml(student.status)}</span>
            </li>
        `).join('')
        : '<li class="p-4 text-center text-[10px] italic text-stone-500">No students are enrolled in this course.</li>';

    content.innerHTML = `
        <div class="grid gap-4 lg:grid-cols-2">
            <section>
                <div class="mb-2 flex items-center justify-between">
                    <h3 class="text-sm font-extrabold text-slate-900">Grading Components</h3>
                    <span class="text-[10px] font-semibold text-stone-500">${Number(template.units).toFixed(1)} units</span>
                </div>
                <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">${periodMarkup}</div>
            </section>
            <section>
                <div class="mb-2 flex items-center justify-between">
                    <h3 class="text-sm font-extrabold text-slate-900">Enrolled Students</h3>
                    <span class="text-[10px] font-semibold text-stone-500">${students.length} enrolled</span>
                </div>
                <ul tabindex="0" aria-label="Enrolled students" style="max-height:55vh;overflow-y:auto;overscroll-behavior:contain" class="rounded-xl border border-stone-200 bg-white">${studentMarkup}</ul>
            </section>
        </div>
    `;
}

async function copyActiveClassCode() {
    const code = document.getElementById('classCodeDisplay').dataset.code;
    const status = document.getElementById('classCodeCopyStatus');
    if (!code) {
        status.textContent = 'No class code is available yet.';
        return;
    }
    if (!navigator.clipboard?.writeText) {
        status.textContent = 'Clipboard access is unavailable in this browser.';
        return;
    }
    try {
        await navigator.clipboard.writeText(code);
        status.textContent = 'Class code copied.';
    } catch (error) {
        status.textContent = 'Could not copy the class code. Please copy it manually.';
    }
}

async function removeTemplate(id) {
    if (!confirm("Remove this published syllabus from database?")) return;

    try {
        await API.delete(`/templates/${id}`);
        invalidateStandings();
        if (routedTemplateId === id) {
            replaceTemplateRoute(0);
            await openProfessorTemplate(0, { updateHistory: false });
        }
        await loadProfessorTemplates({ force: true });
    } catch (error) {
        handleProfessorLoadError(error);
    }
}

function initializeClassStanding() {
    const courseFilter = document.getElementById('courseFilter');
    const rankSort = document.getElementById('rankSort');
    const studentSearch = document.getElementById('studentSearch');
    if (!courseFilter || !rankSort || !studentSearch) return;
    updateCourseOptions();
    courseFilter.addEventListener('change', () => {
        renderClassStanding();
        emitCohortContext();
    });
    rankSort.addEventListener('change', renderClassStanding);
    studentSearch.addEventListener('input', renderClassStanding);
    document.querySelectorAll('.standing-filter').forEach(button => {
        button.addEventListener('click', () => {
            activeStandingFilter = button.dataset.standingFilter;
            document.querySelectorAll('.standing-filter').forEach(filterButton => {
                filterButton.className = filterButton === button
                    ? 'standing-filter px-3 py-1.5 rounded-full bg-maroon-900 text-white text-[11px] font-bold'
                    : 'standing-filter px-3 py-1.5 rounded-full bg-stone-100 text-stone-700 text-[11px] font-bold';
            });
            renderClassStanding();
        });
    });
    renderClassStanding();
    emitCohortContext();
}

function updateCourseOptions() {
    const courseFilter = document.getElementById('courseFilter');
    const selected = courseFilter.value;
    courseFilter.innerHTML = '<option value="all">All Enrolled Sections (Overall Standing)</option>';
    standingCourses.forEach(course => {
        const option = document.createElement('option');
        option.value = String(course.id);
        option.textContent = `${course.code} — ${course.title}`;
        courseFilter.appendChild(option);
    });
    if (standingCourses.some(course => String(course.id) === selected)) courseFilter.value = selected;
}

function invalidateStandings() {
    standingsRevision++;
}

async function ensureProfessorStandings() {
    do {
        await loadProfessorStandings();
    } while (loadedStandingsRevision !== standingsRevision);
}

async function loadProfessorStandings({ force = false } = {}) {
    const revision = standingsRevision;
    if (standingsRequest?.revision === revision) return standingsRequest.promise;
    if (!force && loadedStandingsRevision === revision) return;

    const status = document.getElementById('standingRefreshStatus');
    if (loadedStandingsRevision < 0) status.textContent = 'Loading standings…';
    const promise = API.get('/professor/standings').then(data => {
        if (revision !== standingsRevision) return;
        if (!Array.isArray(data.courses)) throw new Error('Invalid standings response.');

        standingCourses = data.courses;
        standingGradeScale = data.gradeScalePairs || data.gradeScale || standingGradeScale;
        loadedStandingsRevision = revision;
        updateCourseOptions();
        renderClassStanding();
        emitCohortContext();

        const dialog = document.getElementById('standingDialog');
        if (dialog.open) showStandingDetails(Number(dialog.dataset.enrollmentId));

        status.textContent = `Last updated: ${new Date(data.updatedAt).toLocaleTimeString()}`;
    }).catch(error => {
        if (revision !== standingsRevision) return;
        if (error.status === 401) window.location.replace('index.html');
        status.textContent = loadedStandingsRevision < 0
            ? 'Could not load standings. Retrying automatically.'
            : 'Could not refresh. Showing previous data; retrying automatically.';
        throw error;
    });
    standingsRequest = { revision, promise };
    try {
        await promise;
    } finally {
        if (standingsRequest?.promise === promise) standingsRequest = undefined;
    }
}

async function refreshStandings() {
    if (!professorDashboardReady || document.hidden || activeProfessorTab !== 'standing') return;
    try {
        await loadProfessorStandings({ force: true });
        if (loadedStandingsRevision !== standingsRevision && activeProfessorTab === 'standing' && !document.hidden) {
            await loadProfessorStandings();
        }
    } catch {
        // The standings status shows the error and the next visible refresh retries.
    }
}

window.getStandingCourses = () => standingCourses;
window.ensureProfessorStandings = ensureProfessorStandings;

window.refreshProfessorDataAfterImport = async () => {
    invalidateStandings();
    const editingId = editingTemplateId;
    const revision = editorRevision;
    const refreshLocks = editingId && initialTemplate ? refreshTemplateLocks(editingId, revision) : null;
    await Promise.all([ensureProfessorStandings(), refreshLocks]);
};

async function refreshTemplateLocks(editingId, revision) {
    const detail = await API.get('/templates/' + editingId);
    if (revision !== editorRevision) return;
    for (const section of document.querySelectorAll('.period-components')) {
        const period = section.dataset.period;
        for (const row of section.querySelectorAll('.component-row')) {
            const id = row.querySelector('.comp-id').value;
            if (detail.lockedComponents?.[period]?.includes(Number(id))) {
                const remove = row.querySelector('.remove-component');
                remove.disabled = true;
                remove.title = 'This component has saved scores.';
            }
        }
    }
    initialTemplate = detail.template;
    initialLockedComponents = detail.lockedComponents || {};
}

function selectedCourses() {
    const selectedId = document.getElementById('courseFilter').value;
    return selectedId === 'all' ? standingCourses : standingCourses.filter(course => String(course.id) === selectedId);
}

function emitCohortContext() {
    const detail = {
        page: 'professor-dashboard',
        courses: selectedCourses(),
        gradeScale: standingGradeScale
    };
    window.__rbaProfessorContext = detail;
    document.dispatchEvent(new CustomEvent('rba:context', { detail }));
}

function getVisibleStandings() {
    const courses = selectedCourses();
    const search = document.getElementById('studentSearch').value.trim().toLocaleLowerCase();
    const rows = courses.flatMap(course => course.students.map(student => ({ ...student, course })));
    return rows.filter(row => {
        const matchesFilter = activeStandingFilter === 'all' ||
            (activeStandingFilter === 'top' && row.percentage !== null && row.percentage >= 90) ||
            (activeStandingFilter === 'risk' && row.percentage !== null && row.percentage < 75);
        const matchesSearch = !search ||
            row.student.toLocaleLowerCase().includes(search) ||
            row.email.toLocaleLowerCase().includes(search) ||
            row.course.code.toLocaleLowerCase().includes(search) ||
            row.course.title.toLocaleLowerCase().includes(search);
        return matchesFilter && matchesSearch;
    });
}

function formatPercentage(value) {
    return value === null || value === undefined ? '—' : `${Number(value).toFixed(1)}%`;
}

function formatPoints(value) {
    return Number(value).toFixed(2).replace(/\.?0+$/, '');
}

function standingStatus(row) {
    if (row.percentage === null) return { label: row.status, style: 'bg-stone-100 text-stone-600' };
    if (row.percentage < 75) return { label: row.status === 'Complete' ? 'At Risk' : 'At Risk · Provisional', style: 'bg-rose-100 text-rose-700' };
    if (row.status !== 'Complete') return { label: 'Provisional', style: 'bg-amber-100 text-amber-800' };
    if (row.percentage >= 90) return { label: 'Outstanding', style: 'bg-emerald-100 text-emerald-700' };
    return { label: 'Good Standing', style: 'bg-blue-100 text-blue-700' };
}

function renderClassStanding() {
    const courses = selectedCourses();
    const rows = getVisibleStandings();
    const allRows = courses.flatMap(course => course.students.map(student => ({ ...student, course })));
    const gradedRows = allRows.filter(row => row.percentage !== null);
    const rankedRows = [...gradedRows].sort((a, b) => b.percentage - a.percentage);
    const top = rankedRows[0];
    const average = gradedRows.length
        ? gradedRows.reduce((total, row) => total + row.percentage, 0) / gradedRows.length
        : null;
    const atRisk = gradedRows.filter(row => row.percentage < 75).length;
    document.getElementById('topPerformerValue').textContent = top ? formatPercentage(top.percentage) : '—';
    document.getElementById('topPerformerName').textContent = top
        ? `${top.student} · ${top.course.code}`
        : 'No graded students';
    document.getElementById('classAverageValue').textContent = formatPercentage(average);
    document.getElementById('enrolledCountValue').textContent = String(allRows.length);
    document.getElementById('courseCountNote').textContent = `Across ${courses.length} ${courses.length === 1 ? 'course' : 'courses'}`;
    document.getElementById('atRiskValue').textContent = `${atRisk} ${atRisk === 1 ? 'Student' : 'Students'}`;
    document.getElementById('courseScopeLabel').textContent = courses.length === 1
        ? `${courses[0].code} · ${courses[0].title}`
        : 'Across all your active classes';

    renderDistribution(gradedRows, average);
    renderStandingTable(courses, rows, allRows);
}

function renderDistribution(rows, average) {
    const chart = document.getElementById('distributionChart');
    const summary = document.getElementById('distributionSummary');
    const bins = [
        { min: 0, max: 65, label: '<65%' },
        { min: 65, max: 70, label: '65–69%' },
        { min: 70, max: 75, label: '70–74%' },
        { min: 75, max: 80, label: '75–79%' },
        { min: 80, max: 85, label: '80–84%' },
        { min: 85, max: 90, label: '85–89%' },
        { min: 90, max: 95, label: '90–94%' },
        { min: 95, max: 101, label: '95–100%' }
    ];
    const counts = bins.map(bin => rows.filter(row => row.percentage >= bin.min && row.percentage < bin.max).length);
    const width = 760;
    const left = 28;
    const right = 12;
    const top = 26;
    const baseline = 184;
    const plotWidth = width - left - right;
    const plotHeight = baseline - top;
    const binWidth = plotWidth / bins.length;
    const maxCount = Math.max(1, ...counts);
    // The bars have equal visual widths even though the first score range is wider.
    const scoreX = percentage => {
        const score = Math.max(0, Math.min(100, percentage));
        const index = bins.findIndex(bin => score < bin.max);
        const { min, max } = bins[index];
        return left + (index + (score - min) / (Math.min(max, 100) - min)) * binWidth;
    };
    const averageX = average === null ? null : scoreX(average);
    const variance = rows.length
        ? rows.reduce((total, row) => total + Math.pow(row.percentage - average, 2), 0) / rows.length
        : 0;
    const deviation = Math.sqrt(variance) || 1;
    const samplesPerBin = 16;
    const curveScores = rows.length ? bins.flatMap(({ min, max }) =>
        Array.from({ length: samplesPerBin }, (_, index) =>
            min + (Math.min(max, 100) - min) * index / samplesPerBin)) : [];
    if (rows.length) curveScores.push(average, 100);
    const curvePoints = curveScores.sort((a, b) => a - b).map(score => {
        const normalized = Math.exp(-0.5 * Math.pow((score - average) / deviation, 2));
        const y = baseline - normalized * plotHeight * 0.88;
        return `${scoreX(score).toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const bars = bins.map((bin, index) => {
        const height = counts[index] ? counts[index] / maxCount * plotHeight * 0.72 : 0;
        const x = left + index * binWidth + binWidth * 0.1;
        const y = baseline - height;
        const fill = index < 3 ? '#f2bdc7' : index < 6 ? '#b9e8c9' : '#f4d98f';
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(binWidth * 0.8).toFixed(1)}" height="${height.toFixed(1)}" rx="4" fill="${fill}"/>
            ${counts[index] ? `<text x="${(x + binWidth * 0.4).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" fill="#78716c" font-size="11">${counts[index]}</text>` : ''}
            <text x="${(left + index * binWidth + binWidth / 2).toFixed(1)}" y="205" text-anchor="middle" fill="#57534e" font-size="10">${bin.label}</text>`;
    }).join('');
    const gridLines = [0, Math.ceil(maxCount / 2), maxCount].filter((value, index, values) => values.indexOf(value) === index).map(value => {
        const y = baseline - value / maxCount * plotHeight * 0.72;
        return `<line x1="${left}" y1="${y.toFixed(1)}" x2="${width - right}" y2="${y.toFixed(1)}" stroke="#f1efeb" stroke-width="1"/>`;
    }).join('');

    chart.innerHTML = `${gridLines}${bars}
        ${averageX === null ? '' : `<line x1="${averageX.toFixed(1)}" y1="${top}" x2="${averageX.toFixed(1)}" y2="${baseline}" stroke="#c58b32" stroke-width="1" stroke-dasharray="3 3"/>
            <rect x="${Math.max(left, Math.min(width - 112, averageX - 40)).toFixed(1)}" y="3" width="80" height="17" rx="5" fill="#4a0415"/>
            <text x="${Math.max(left + 40, Math.min(width - 72, averageX)).toFixed(1)}" y="14.5" text-anchor="middle" fill="white" font-size="10" font-weight="700">Mean ${formatPercentage(average)}</text>`}
        ${curvePoints ? `<polyline points="${curvePoints}" fill="none" stroke="#6b0820" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
        <line x1="${left}" y1="${baseline}" x2="${width - right}" y2="${baseline}" stroke="#e7e5e4" stroke-width="1"/>`;
    summary.textContent = rows.length
        ? `Mean standing: ${formatPercentage(average)} · ${rows.length} evaluated ${rows.length === 1 ? 'student' : 'students'}`
        : 'No evaluated standings available.';
}

function renderStandingTable(courses, rows, allRows) {
    const tableHead = document.getElementById('standingTableHead');
    const tableBody = document.getElementById('standingTableBody');
    const showCourse = document.getElementById('courseFilter').value === 'all';
    const components = courses.length === 1 ? courses[0].components : [];
    tableHead.innerHTML = `<tr class="bg-stone-50 text-[11px] uppercase tracking-wide text-stone-600 border-b border-stone-200">
        <th class="p-3">Rank</th><th class="p-3">Student</th>${showCourse ? '<th class="p-3">Course</th>' : ''}
        <th class="p-3">Overall Grade</th>${components.map(component => `<th class="p-3">${periodLabels[component.period]} · ${escapeHtml(component.name)} (${component.weight}%)</th>`).join('')}
        <th class="p-3">Status / Coverage</th><th class="p-3 text-right">Action</th></tr>`;
    const sort = document.getElementById('rankSort').value;
    const rankByEnrollment = new Map();
    courses.forEach(course => {
        const ranked = allRows.filter(row => row.course.id === course.id && row.percentage !== null)
            .sort((a, b) => b.percentage - a.percentage);
        let rank = 0;
        let previousScore = null;
        ranked.forEach((row, index) => {
            if (row.percentage !== previousScore) rank = index + 1;
            rankByEnrollment.set(row.enrollmentId, rank);
            previousScore = row.percentage;
        });
    });
    rows.sort((a, b) => {
        if (sort === 'name') return a.student.localeCompare(b.student);
        if (a.percentage === null) return b.percentage === null ? a.student.localeCompare(b.student) : 1;
        if (b.percentage === null) return -1;
        return sort === 'asc' ? a.percentage - b.percentage : b.percentage - a.percentage;
    });
    tableBody.innerHTML = rows.map(row => {
        const status = standingStatus(row);
        const componentCells = components.map(component => {
            const item = row.components.find(result => result.id === component.id);
            return `<td class="p-3 text-stone-700">${formatPercentage(item?.percentage ?? null)}</td>`;
        }).join('');
        const current = formatPercentage(row.percentage);
        const progressText = `${row.gradedWeight}% course weight covered`;
        return `<tr class="hover:bg-stone-50/80">
            <td class="p-3 font-bold text-stone-600">${rankByEnrollment.has(row.enrollmentId) ? `#${rankByEnrollment.get(row.enrollmentId)}` : '—'}</td>
            <td class="p-3"><p class="font-bold text-slate-800">${escapeHtml(row.student)}</p><p class="mt-1 text-[11px] text-stone-600">${escapeHtml(row.email)}</p></td>
            ${showCourse ? `<td class="p-3 font-semibold text-stone-700">${escapeHtml(row.course.code)}</td>` : ''}
            <td class="p-3"><span class="font-black text-slate-900">${current}</span>${row.percentage !== null ? `<div class="mt-1.5 h-1.5 w-20 rounded-full bg-stone-100"><div class="h-1.5 rounded-full ${row.percentage < 75 ? 'bg-rose-500' : 'bg-maroon-900'}" style="width:${Math.max(0, Math.min(100, row.percentage))}%"></div></div>` : ''}</td>
            ${componentCells}
            <td class="p-3"><span class="inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold ${status.style}">${status.label}</span><p class="mt-1 text-[11px] text-stone-600">${progressText}</p></td>
            <td class="p-3 text-right"><button type="button" data-enrollment-id="${row.enrollmentId}" class="standing-detail-button rounded-md border border-stone-300 px-2.5 py-2 text-[11px] font-bold text-slate-700 hover:bg-stone-100">View Breakdown</button></td>
        </tr>`;
    }).join('');
    tableBody.querySelectorAll('.standing-detail-button').forEach(button => {
        button.addEventListener('click', () => showStandingDetails(Number(button.dataset.enrollmentId)));
    });
    document.getElementById('standingEmptyState').classList.toggle('hidden', rows.length > 0);
}

function showStandingDetails(enrollmentId) {
    const course = standingCourses.find(item =>
        item.students.some(student => String(student.enrollmentId) === String(enrollmentId))
    );
    const student = course?.students.find(item => String(item.enrollmentId) === String(enrollmentId));
    const dialog = document.getElementById('standingDialog');
    if (!course || !student) { dialog.close(); return; }
    const rankedStudents = [...course.students]
        .filter(item => item.percentage !== null)
        .sort((a, b) => b.percentage - a.percentage);
    const rank = student.percentage === null
        ? null
        : rankedStudents.filter(item => item.percentage > student.percentage).length + 1;
    const topPercent = rank === null || rankedStudents.length === 0
        ? null
        : Math.max(1, Math.ceil(rank / rankedStudents.length * 100));
    const overall = student.percentage === null ? null : Math.max(0, Math.min(100, Number(student.percentage)));
    const scoreStatus = standingStatus(student);

    document.getElementById('standingDialogInitials').textContent = student.student
        .trim().split(/\s+/).slice(0, 2).map(part => part.charAt(0)).join('').toUpperCase();
    document.getElementById('standingDialogCourse').textContent = `${course.code} · ${course.title}`;
    document.getElementById('standingDialogStudent').textContent = student.student;
    document.getElementById('standingDialogEmail').textContent = student.email;
    document.getElementById('standingDialogRankBadge').textContent = rank === null
        ? 'Not ranked'
        : `Rank #${rank} · Top ${topPercent}%`;
    const benchmark = rankedStudents[0];
    document.getElementById('standingDialogBenchmark').textContent = benchmark
        ? `${formatPercentage(benchmark.percentage)} · ${benchmark.student}`
        : 'No evaluated standings';
    document.getElementById('standingDialogOverall').textContent = formatPercentage(overall);
    const overallRing = document.getElementById('standingDialogOverallRing');
    overallRing.style.background = overall === null
        ? 'conic-gradient(#e7e5e4 0%, #e7e5e4 100%)'
        : `conic-gradient(#6b0820 ${overall}%, #e7e5e4 ${overall}% 100%)`;
    overallRing.setAttribute('aria-label', overall === null
        ? 'No overall standing available'
        : `Overall standing ${formatPercentage(overall)}`);
    const standingSummary = student.percentage === null
        ? student.status === 'Invalid weights' ? 'The grading weights need correction.' : 'No scores have been entered.'
        : `${student.status === 'Complete' ? 'Current' : 'Provisional'} weighted score from saved assessments.`;
    document.getElementById('standingDialogSummary').textContent = standingSummary;
    document.getElementById('standingDialogRank').textContent = rank === null ? 'Unranked' : `#${rank} in ${course.code}`;
    document.getElementById('standingDialogEnrollment').textContent = `${rankedStudents.length} / ${course.students.length} ranked`;
    document.getElementById('standingDialogCoverage').textContent = `${Number(student.gradedWeight).toFixed(1)}%`;
    const statusElement = document.getElementById('standingDialogStatus');
    statusElement.textContent = scoreStatus.label;
    statusElement.className = `mt-1 text-xs font-extrabold ${
        scoreStatus.style.includes('rose') ? 'text-rose-700'
            : scoreStatus.style.includes('emerald') ? 'text-emerald-700'
                : scoreStatus.style.includes('blue') ? 'text-blue-700'
                    : scoreStatus.style.includes('amber') ? 'text-amber-800'
                        : 'text-stone-600'
    }`;
    document.getElementById('standingDialogBreakdown').innerHTML = student.components.map(component => {
        const percentage = component.percentage === null
            ? null
            : Math.max(0, Math.min(100, Number(component.percentage)));
        const effectiveWeight = Number(component.weight) / 2;
        const assessments = component.assessments.length
            ? component.assessments.map(assessment => `<li class="flex justify-between gap-2 py-1 text-[11px] text-stone-600"><span class="truncate">${escapeHtml(assessment.title)}</span><span class="shrink-0 font-semibold">${formatPoints(assessment.score)} / ${Number(assessment.max)}</span></li>`).join('')
            : '<li class="py-1 text-[11px] italic text-stone-500">No scores entered</li>';
        return `<article class="rounded-lg border border-stone-100 bg-[#fbfaf8] p-3">
            <div class="flex items-center justify-between gap-2">
                <h4 class="line-clamp-2 text-xs font-extrabold text-slate-800">${escapeHtml(component.name)}</h4>
                <strong class="shrink-0 text-base font-black text-slate-900">${formatPercentage(percentage)}</strong>
            </div>
            <p class="mt-1 text-[11px] text-stone-600">${periodLabels[component.period]} · ${effectiveWeight}% course weight</p>
            <div class="mt-2 h-2 overflow-hidden rounded-full bg-stone-200" role="img" aria-label="${escapeHtml(component.name)}: ${formatPercentage(percentage)}">
                <div class="h-full rounded-full ${percentage === null ? 'bg-stone-400' : percentage >= 90 ? 'bg-emerald-600' : percentage >= 75 ? 'bg-blue-600' : 'bg-amber-600'}" style="width:${percentage ?? 0}%"></div>
            </div>
            <p class="mt-1 text-[11px] font-semibold ${percentage === null ? 'text-stone-500' : 'text-emerald-700'}">${percentage === null ? 'Pending scores' : `${formatPoints(component.score)} / ${Number(component.max)} points`}</p>
            <details class="mt-2 border-t border-stone-200 pt-2 text-left">
                <summary class="cursor-pointer text-[11px] font-bold text-stone-600">Assessment scores</summary>
                <ul class="mt-1">${assessments}</ul>
            </details>
        </article>`;
    }).join('') || '<p class="col-span-full text-center text-[9px] text-stone-500">This course has no grading components.</p>';
    dialog.dataset.enrollmentId = String(enrollmentId);
    if (!dialog.open) {
        setStandingDialogScrollLock(true);
        dialog.showModal();
    }
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}
