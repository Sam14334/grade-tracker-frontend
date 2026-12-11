const periodLabels = { midterms: 'Midterms', finals: 'Finals' };
const SCHOLARSHIP_DEFAULT_CUTOFF = 2.00;
const studentTabs = ['dashboard', 'grades', 'templates', 'archive'];

let dashboardData = null;
let semesterArchive;
let studentGradesData = [];
let targetGwaGoal = null;
let gwaGoalStorageKey = '';
let scholarshipRiskReviewEnrollmentId = null;
let scholarshipRiskSessionKey = '';
let trendChartResizeTimer = null;
let trendChartResizeListenerAttached = false;
let trendChartResizeObserver = null;
let trendChartRenderedWidth = 0;

document.addEventListener("DOMContentLoaded", bootstrapStudentDashboard);
window.addEventListener('popstate', () => switchTab(window.location.hash.slice(1) || 'dashboard', false));

function isValidStudentAnalytics(analytics) {
    return analytics !== null && typeof analytics === 'object' &&
        (analytics.currentGwa === null ||
            (typeof analytics.currentGwa === 'number' && Number.isFinite(analytics.currentGwa))) &&
        Number.isInteger(analytics.finalizedSubjects) &&
        Number.isInteger(analytics.totalSubjects) &&
        Number.isInteger(analytics.atOrWithinTarget) &&
        analytics.finalizedSubjects >= 0 &&
        analytics.totalSubjects >= analytics.finalizedSubjects &&
        analytics.atOrWithinTarget >= 0 &&
        analytics.atOrWithinTarget <= analytics.finalizedSubjects;
}

async function bootstrapStudentDashboard() {
    switchTab(window.location.hash.slice(1) || 'dashboard', false);
    try {
        if (!await ProtectedPage.requireSession()) return;

        semesterArchive = initializeSemesterArchive('student', async () => {
            await dashboardReady;
            await loadStudentDashboardData();
            renderEnrolledTemplates();
            recalculateGradesAndStats(false);
            emitRbaContext();
        }, async () => {
            await dashboardReady;
            const data = await loadStudentDashboardData();
            return data.courses;
        });
        if (window.location.hash === '#archive') semesterArchive.show();
        const dashboardReady = loadStudentDashboardData().then(initStudentDashboard);
        await dashboardReady;
    } catch (error) {
        if (error.status === 401) {
            window.location.replace('index.html');
            return;
        }
        showStudentAlert(error.message, 'error');
    }
}

async function loadStudentDashboardData() {
    const data = await API.get('/student/dashboard');
    if (!isValidStudentAnalytics(data.analytics) || !Array.isArray(data.courses)) {
        throw new Error('The dashboard returned invalid data. Please reload this page.');
    }
    API.setCsrfToken(data.csrfToken);
    dashboardData = data;
    window.studentDashboardData = {
        userId: data.user.userId,
        csrfToken: data.csrfToken,
        targetGrades: data.targetGrades,
        gradeScale: data.gradeScale,
        gradeScalePairs: data.gradeScalePairs,
        enrolledCourses: data.courses
    };

    const temporaryRows = studentGradesData.filter(course => !course.enrollmentId);
    studentGradesData = data.courses.map(course => ({
        id: course.templateId,
        enrollmentId: course.enrollmentId,
        subject: course.code,
        title: course.title,
        grade: course.grade ?? null,
        percentage: course.percentage ?? null,
        gradedWeight: course.gradedWeight ?? 0,
        gradeStatus: course.gradeStatus ?? 'Incomplete',
        target: course.target,
        units: course.units,
        isTermArchived: course.isTermArchived === true
    }));
    studentGradesData.push(...temporaryRows);
    return data;
}

function initStudentDashboard(data) {
    const displayName = data.user.fullName || data.user.email;
    document.getElementById('userInitial').textContent = displayName.charAt(0).toUpperCase();
    document.getElementById('userNameDisplay').textContent = displayName;
    document.getElementById('welcomeName').textContent = displayName;
    document.getElementById('currentDate').textContent = new Date().toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric'
    });

    gwaGoalStorageKey = `targetGwaGoal:${data.user.userId}`;
    try {
        const savedGoal = localStorage.getItem(gwaGoalStorageKey);
        const parsedGoal = savedGoal === null || savedGoal.trim() === '' ? NaN : Number(savedGoal);
        if (Number.isFinite(parsedGoal) && parsedGoal >= 1 && parsedGoal <= 5) targetGwaGoal = parsedGoal;
    } catch {
        // The dashboard still works when browser storage is disabled.
    }

    const goalInput = document.getElementById('thresholdSettingInput');
    if (targetGwaGoal !== null) goalInput.value = targetGwaGoal.toFixed(2);
    document.getElementById('gwaGoalForm').addEventListener('submit', event => {
        event.preventDefault();
        saveSettings();
    });

    document.getElementById('enrollForm').addEventListener('submit', submitEnrollment);
    document.getElementById('logoutBtn').addEventListener('click', logoutStudent);
    initializeAddCourseDialog();
    initStudentChartDialog();

    renderEnrolledTemplates();
    renderGradesTable();
    recalculateGradesAndStats(false);
    scheduleTrendChart();

    const params = new URLSearchParams(window.location.search);
    let tabHint = '';
    if (params.get('error')) {
        showStudentAlert(params.get('error'), 'error');
        tabHint = 'templates';
    } else if (params.get('enrolled') === 'success') {
        showStudentAlert("Class enrolled successfully. Your professor's grading template is shown below.", 'success');
        tabHint = 'templates';
    } else if (params.get('target') === 'saved') {
        showStudentAlert('Target grade saved. The exam predictor will use this target.', 'success');
        tabHint = 'grades';
    } else if (params.get('target') === 'error') {
        showStudentAlert('Could not save the target grade. Please try again.', 'error');
        tabHint = 'grades';
    } else if (params.get('unenrolled') === 'success') {
        showStudentAlert('Course removed from your enrollments.', 'success');
        tabHint = 'grades';
    } else if (params.get('unenrolled') === 'error') {
        showStudentAlert('Could not remove the course. Please try again.', 'error');
        tabHint = 'grades';
    }

    if (tabHint) {
        const hashTab = window.location.hash.slice(1);
        const tab = studentTabs.includes(hashTab) ? hashTab : tabHint;
        switchTab(tab, false);
        window.history.replaceState({}, document.title, window.location.pathname + '#' + tab);
    }

    emitRbaContext();
    initializeScholarshipRiskAlert(data.user.userId);
}

function initializeScholarshipRiskAlert(userId) {
    const dialog = document.getElementById('scholarshipRiskDialog');
    const openButton = document.getElementById('scholarshipRiskButton');
    const dontShowCheckbox = document.getElementById('scholarshipRiskDontShow');
    const storageStatus = document.getElementById('scholarshipRiskStorageStatus');
    const preferenceKey = `scholarshipRiskAlert:noAutoShow:${userId}`;
    scholarshipRiskSessionKey = `scholarshipRiskAlert:shown:${userId}`;

    if (!dialog || !openButton || !dontShowCheckbox) return;

    const openDialog = () => {
        updateScholarshipRiskAlert();
        if (!dialog.open) dialog.showModal();
    };

    openButton.addEventListener('click', openDialog);
    document.getElementById('scholarshipRiskClose').addEventListener('click', () => dialog.close());
    document.getElementById('scholarshipRiskDismiss').addEventListener('click', () => dialog.close());
    document.getElementById('scholarshipRiskReview').addEventListener('click', () => {
        dialog.close();
        if (scholarshipRiskReviewEnrollmentId !== null) {
            window.location.href = `course_scores.html?enrollment_id=${encodeURIComponent(scholarshipRiskReviewEnrollmentId)}`;
            return;
        }
        switchTab('grades');
    });
    dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => openButton.focus());

    let dontShowAgain = false;
    try {
        dontShowAgain = localStorage.getItem(preferenceKey) === 'true';
    } catch (error) {
        console.warn('Could not read the scholarship alert preference.', error);
    }
    dontShowCheckbox.checked = dontShowAgain;
    dontShowCheckbox.addEventListener('change', () => {
        try {
            if (dontShowCheckbox.checked) localStorage.setItem(preferenceKey, 'true');
            else localStorage.removeItem(preferenceKey);
            storageStatus.hidden = true;
        } catch (error) {
            console.error('Could not save the scholarship alert preference.', error);
            dontShowCheckbox.checked = !dontShowCheckbox.checked;
            storageStatus.textContent = 'This browser could not save your preference. The alert may appear again after login.';
            storageStatus.hidden = false;
        }
    });

    updateScholarshipRiskAlert();

    let alreadyShownThisSession = false;
    try {
        alreadyShownThisSession = sessionStorage.getItem(scholarshipRiskSessionKey) === 'true';
    } catch (error) {
        console.warn('Could not read the scholarship alert session state.', error);
    }

    if (!dontShowAgain && !alreadyShownThisSession) {
        window.setTimeout(() => {
            if (dashboardData?.analytics.currentGwa === null ||
                dashboardData?.analytics.currentGwa === undefined) return;

            try {
                sessionStorage.setItem(scholarshipRiskSessionKey, 'true');
            } catch (error) {
                console.warn('Could not save the scholarship alert session state.', error);
            }
            openDialog();
        }, 250);
    }
}

function updateScholarshipRiskAlert() {
    if (!dashboardData) return;

    const dialog = document.getElementById('scholarshipRiskDialog');
    if (!dialog) return;

    const cutoff = targetGwaGoal ?? SCHOLARSHIP_DEFAULT_CUTOFF;
    const gradedCourses = dashboardData.courses.filter(course => Number.isFinite(course.grade));
    const currentGwa = dashboardData.analytics.currentGwa;
    const isAtRisk = currentGwa !== null && currentGwa > cutoff;
    const badge = document.getElementById('scholarshipRiskBadge');

    dialog.dataset.risk = currentGwa === null ? 'unknown' : isAtRisk ? 'risk' : 'safe';
    badge.dataset.status = currentGwa === null ? 'neutral' : isAtRisk ? 'risk' : 'safe';
    badge.textContent = currentGwa === null ? 'NEED SCORES' : isAtRisk ? 'AT RISK' : 'ON TRACK';
    document.getElementById('scholarshipRiskGwa').textContent = currentGwa === null ? '--' : currentGwa.toFixed(2);
    document.getElementById('scholarshipRiskCutoff').textContent = `≤ ${cutoff.toFixed(2)}`;
    document.getElementById('scholarshipRiskCutoffNote').textContent = targetGwaGoal === null
        ? 'Default cutoff; update your GWA target if needed.'
        : 'Based on your saved GWA target.';
    document.getElementById('scholarshipRiskGap').textContent = currentGwa === null
        ? '--'
        : `${currentGwa > cutoff ? '+' : ''}${(currentGwa - cutoff).toFixed(2)}`;
    document.getElementById('scholarshipRiskGapNote').textContent = currentGwa === null
        ? 'Add course grades to compare'
        : currentGwa > cutoff ? 'Above cutoff' : currentGwa < cutoff ? 'Below cutoff' : 'At the cutoff';
    document.getElementById('scholarshipRiskLevel').textContent = currentGwa === null
        ? 'Need scores'
        : isAtRisk ? 'High' : 'On track';
    document.getElementById('scholarshipRiskSubjects').textContent = dashboardData.analytics.finalizedSubjects
        ? `Based on ${dashboardData.analytics.finalizedSubjects} finalized ${dashboardData.analytics.finalizedSubjects === 1 ? 'subject' : 'subjects'}`
        : 'No graded courses yet';

    renderScholarshipRiskCourses(gradedCourses, cutoff);
}

function renderScholarshipRiskCourses(gradedCourses, cutoff) {
    const list = document.getElementById('scholarshipRiskCourseList');
    const empty = document.getElementById('scholarshipRiskEmpty');
    const reviewButton = document.getElementById('scholarshipRiskReview');
    const rankedCourses = [...gradedCourses]
        .sort((a, b) => b.grade - a.grade)
        .slice(0, 3);

    scholarshipRiskReviewEnrollmentId = rankedCourses.find(course =>
        course.grade > cutoff && Number.isInteger(course.enrollmentId) && course.enrollmentId > 0
    )?.enrollmentId ?? rankedCourses.find(course =>
        Number.isInteger(course.enrollmentId) && course.enrollmentId > 0
    )?.enrollmentId ?? null;

    reviewButton.textContent = scholarshipRiskReviewEnrollmentId === null
        ? 'Review Scores'
        : `Review ${rankedCourses.find(course => course.enrollmentId === scholarshipRiskReviewEnrollmentId)?.code ?? 'Course'} Scores`;
    list.replaceChildren();
    empty.hidden = rankedCourses.length > 0;

    for (const course of rankedCourses) {
        const row = document.createElement('article');
        row.className = 'scholarship-risk-course';

        const details = document.createElement('div');
        details.className = 'scholarship-risk-course-details';
        const title = document.createElement('strong');
        title.textContent = `${course.code || 'Course'}${course.title ? ` · ${course.title}` : ''}`;
        const component = course.componentResults
            ?.filter(item => Number.isFinite(Number(item.percentage)))
            .sort((a, b) => Number(a.percentage) - Number(b.percentage))[0];
        const gradeDetails = document.createElement('span');
        gradeDetails.textContent = `${Number.isFinite(course.percentage) ? `${course.percentage.toFixed(1)}% · ` : ''}GWA ${course.grade.toFixed(2)}${component?.name ? ` · Weakest: ${component.name}` : ''}`;
        details.append(title, gradeDetails);
        row.append(details);

        const impact = document.createElement('span');
        impact.className = 'scholarship-risk-course-impact';
        impact.dataset.status = course.grade > cutoff ? 'risk' : 'watch';
        impact.textContent = course.grade > cutoff ? 'High Impact' : 'Watch';
        row.append(impact);

        if (Number.isInteger(course.enrollmentId) && course.enrollmentId > 0) {
            const link = document.createElement('a');
            link.href = `course_scores.html?enrollment_id=${encodeURIComponent(course.enrollmentId)}`;
            link.textContent = 'Open';
            link.setAttribute('aria-label', `Open scores for ${course.code || 'course'}`);
            row.append(link);
        }

        list.append(row);
    }
}

function emitRbaContext() {
    if (!dashboardData) return;

    const detail = {
        page: 'student-dashboard',
        courses: dashboardData.courses,
        gradeScale: dashboardData.gradeScalePairs ?? dashboardData.gradeScale ?? []
    };
    window.__rbaStudentContext = detail;
    document.dispatchEvent(new CustomEvent('rba:context', { detail }));
}

function showStudentAlert(message, type = 'error') {
    const container = document.getElementById('studentAlerts');
    if (!container) return;

    const alert = document.createElement('p');
    alert.setAttribute('role', type === 'error' ? 'alert' : 'status');
    alert.className = type === 'error'
        ? 'bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-2xl text-sm'
        : 'bg-emerald-50 border border-emerald-200 text-emerald-800 p-4 rounded-2xl text-sm';
    alert.textContent = message;
    container.replaceChildren(alert);

    window.setTimeout(() => alert.remove(), 5000);
}

function renderEnrolledTemplates() {
    const container = document.getElementById('enrolledTemplatesList');
    container.innerHTML = '';

    if (!dashboardData || dashboardData.courses.length === 0) {
        container.innerHTML = '<p class="text-xs text-stone-400 italic">No enrolled templates found.</p>';
        return;
    }

    dashboardData.courses.forEach(course => {
        const card = document.createElement('div');
        card.className = 'bg-white p-5 rounded-3xl border border-stone-200 shadow-sm space-y-3';

        const componentsHtml = Object.entries(periodLabels).map(([period, label]) => `
            <section class="min-w-0 rounded-xl border border-stone-200 bg-[#fbf9f5] p-3">
                <div class="flex items-center justify-between gap-3">
                    <p class="font-bold text-maroon-900">${label}</p>
                    <span class="shrink-0 font-bold text-maroon-900">100%</span>
                </div>
                <div class="mt-2 space-y-1.5">
                    ${course.components.filter(component => component.period === period).map(component => `
                        <div class="flex items-center justify-between gap-4 text-stone-600">
                            <span class="min-w-0 break-words">${escapeGradeText(component.name)}:</span>
                            <span class="shrink-0 font-bold text-slate-800">${Number(component.weight)}%</span>
                        </div>`).join('')}
                </div>
            </section>
        `).join('');

        card.innerHTML = `
            <div class="flex items-start justify-between">
                <div>
                    <span class="text-[10px] font-bold text-maroon-800 bg-maroon-50 px-2 py-0.5 rounded-full border border-maroon-200">ACTIVE SYNC</span>
                    <h4 class="font-extrabold text-slate-900 text-base mt-1">${escapeGradeText(course.code)}</h4>
                    <p class="text-xs text-stone-500 font-medium">${escapeGradeText(course.title)}</p>
                    <p class="text-xs text-stone-500 font-medium">${Number(course.units).toFixed(1)} units</p>
                </div>
                <div class="text-right">
                    <span class="text-[10px] uppercase font-bold text-stone-400 block">Class Code</span>
                    <span class="font-mono font-black text-maroon-900 text-sm bg-[#fbf9f5] px-2.5 py-1 rounded-lg border border-stone-200 inline-block mt-0.5">${escapeGradeText(course.classCode)}</span>
                </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                ${componentsHtml}
            </div>
        `;
        container.appendChild(card);
    });
}

function switchTab(tabId, updateHistory = true) {
    if (!studentTabs.includes(tabId)) return;

    studentTabs.forEach(id => {
        const active = id === tabId;
        document.getElementById(`tab-content-${id}`).classList.toggle('hidden', !active);
        const desktopButton = document.getElementById(`nav-${id}`);
        const mobileButton = document.getElementById(`mobile-${id}`);
        mobileButton.className =
            `flex-1 rounded-xl px-3 py-2 text-xs font-bold ${active ? 'bg-maroon-900 text-white' : 'bg-stone-200 text-stone-700'}`;
        desktopButton.setAttribute('aria-current', active ? 'location' : 'false');
        mobileButton.setAttribute('aria-current', active ? 'location' : 'false');
    });

    if (updateHistory && window.location.hash !== `#${tabId}`) {
        window.history.pushState({}, document.title, `#${tabId}`);
    }

    if (tabId === 'archive') semesterArchive?.show();
    else semesterArchive?.hide();

    if (tabId === 'dashboard') {
        renderStudentTrendChart();
    }
}

function scheduleTrendChart() {
    const load = () => {
        if (!window.google?.charts) {
            const chartElement = document.getElementById('student_trend_chart');
            if (chartElement) {
                chartElement.innerHTML = '<p class="flex min-h-[18rem] items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-stone-50 px-4 text-center text-sm text-stone-500">Subject analytics could not load. Check your connection and refresh the page.</p>';
            }
            return;
        }
        google.charts.load('current', { 'packages': ['corechart'] });
        google.charts.setOnLoadCallback(() => {
            if (!trendChartResizeListenerAttached) {
                const scheduleRedraw = () => {
                    if (document.getElementById('tab-content-dashboard').classList.contains('hidden')) return;
                    const chartElement = document.getElementById('student_trend_chart');
                    if (!chartElement || chartElement.clientWidth <= 0 ||
                        Math.abs(chartElement.clientWidth - trendChartRenderedWidth) < 1 ||
                        trendChartResizeTimer !== null) return;
                    trendChartResizeTimer = window.setTimeout(() => {
                        trendChartResizeTimer = null;
                        if (!document.getElementById('tab-content-dashboard').classList.contains('hidden') &&
                            Math.abs(chartElement.clientWidth - trendChartRenderedWidth) >= 1) {
                            renderStudentTrendChart();
                        }
                    }, 60);
                };
                const chartElement = document.getElementById('student_trend_chart');
                if ('ResizeObserver' in window && chartElement) {
                    trendChartResizeObserver = new ResizeObserver(scheduleRedraw);
                    trendChartResizeObserver.observe(chartElement);
                } else {
                    window.addEventListener('resize', scheduleRedraw, { passive: true });
                    document.addEventListener('sidebar:toggle', scheduleRedraw);
                }
                trendChartResizeListenerAttached = true;
            }
            renderStudentTrendChart();
        });
    };

    if (window.google?.charts) {
        load();
    } else {
        window.addEventListener('load', load, { once: true });
    }
}

function initStudentChartDialog() {
    const dialog = document.getElementById('studentChartDialog');
    const openButton = document.getElementById('expandStudentChartButton');
    const closeButton = document.getElementById('closeStudentChartDialog');

    openButton.addEventListener('click', () => {
        if (dialog.open) return;
        dialog.showModal();
        renderStudentTrendChart();
    });
    closeButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close();
    });
}

function recalculateGradesAndStats(showAlert = true) {
    const inputs = document.querySelectorAll('.grade-input');
    let totalWeightedGrades = 0;
    let totalUnits = 0;
    let gradedUnits = 0;
    let hasGradeBelow250 = false;

    for (const input of document.querySelectorAll('.grade-input, .target-grade-input')) {
        if (!input.checkValidity()) {
            input.reportValidity();
            return;
        }
    }

    inputs.forEach(input => {
        const item = studentGradesData.find(g => g.id === Number(input.getAttribute('data-id')));
        if (item) item.grade = input.value === '' ? null : Number(input.value);
    });

    document.querySelectorAll('.target-grade-input').forEach(input => {
        const item = studentGradesData.find(g => g.id === Number(input.getAttribute('data-id')));
        if (item) item.target = Number(input.value);
    });

    studentGradesData.forEach(item => {
        totalUnits += item.units;
        if (item.grade === null) return;
        if (item.grade > 2.50) hasGradeBelow250 = true;
        totalWeightedGrades += item.grade * item.units;
        gradedUnits += item.units;
    });

    const calculatedGWA = gradedUnits > 0 ? (totalWeightedGrades / gradedUnits).toFixed(2) : '--';

    document.getElementById('calcGwaVal').innerText = calculatedGWA;
    document.getElementById('totalUnitsDisplay').innerText = totalUnits.toFixed(1);

    const diagBox = document.getElementById('ruleDiagnosticBox');
    const diagText = document.getElementById('ruleDiagnosticText');
    const badge = document.getElementById('bannerTargetBadge');

    badge.innerText = targetGwaGoal === null ? 'No GWA target set' : `Target Goal: GWA ≤ ${targetGwaGoal.toFixed(2)}`;

    if (gradedUnits === 0 || gradedUnits < totalUnits) {
        diagBox.className = "bg-white border border-stone-200 p-4 rounded-2xl flex items-start space-x-3 transition-all duration-300";
        diagText.textContent = gradedUnits === 0
            ? 'Open an enrolled course and save its component scores to calculate your GWA.'
            : `Current Estimated GWA: ${calculatedGWA}. Complete the remaining courses to check your target qualification.`;
    } else if (targetGwaGoal === null) {
        diagBox.className = "bg-white border border-stone-200 p-4 rounded-2xl flex items-start space-x-3 transition-all duration-300";
        diagText.textContent = `Current Estimated GWA: ${calculatedGWA}. Set your GWA target to check your qualification.`;
    } else if (parseFloat(calculatedGWA) <= targetGwaGoal && !hasGradeBelow250) {
        diagBox.className = "bg-amber-50 border-l-4 border-amber-500 p-4 rounded-2xl flex items-start space-x-3 transition-all duration-300";
        diagText.innerHTML = `Current Estimated GWA: <strong class="text-maroon-900">${calculatedGWA}</strong> (Qualifies for Target Goal GWA ≤ <strong>${targetGwaGoal.toFixed(2)}</strong>). All grades are 2.50 or better.`;
    } else if (parseFloat(calculatedGWA) <= targetGwaGoal && hasGradeBelow250) {
        diagBox.className = "bg-orange-50 border-l-4 border-orange-500 p-4 rounded-2xl flex items-start space-x-3 transition-all duration-300";
        diagText.innerHTML = `Current Estimated GWA: <strong class="text-orange-900">${calculatedGWA}</strong> (Meets target GWA but has grades worse than 2.50).`;
    } else {
        diagBox.className = "bg-rose-50 border-l-4 border-rose-500 p-4 rounded-2xl flex items-start space-x-3 transition-all duration-300";
        diagText.innerHTML = `Current Estimated GWA: <strong class="text-rose-900">${calculatedGWA}</strong> (Needs improvement to achieve Target Goal GWA ≤ <strong>${targetGwaGoal.toFixed(2)}</strong>).`;
    }

    renderGradesTable();
    renderStudentTrendChart();

    if (showAlert) {
        alert(`Statistics successfully updated! Calculated GWA: ${calculatedGWA}`);
        switchTab('dashboard');
    }
}

function saveSettings() {
    const selectElement = document.getElementById('thresholdSettingInput');
    if (!selectElement) return;

    if (!selectElement.reportValidity()) return;
    const selectedVal = Number(selectElement.value);
    if (!Number.isFinite(selectedVal) || selectedVal < 1 || selectedVal > 5) return;

    targetGwaGoal = selectedVal;
    let stored = false;
    try {
        localStorage.setItem(gwaGoalStorageKey, selectedVal.toString());
        stored = true;
    } catch {
        // Retain the selected goal for this page even without browser storage.
    }

    recalculateGradesAndStats(false);
    updateScholarshipRiskAlert();

    const statusMsg = document.getElementById('saveStatusMsg');
    if (statusMsg) {
        statusMsg.textContent = stored ? 'Saved on this browser.' : 'Applied for this page; browser storage is unavailable.';
        statusMsg.classList.remove('hidden');
        setTimeout(() => {
            statusMsg.classList.add('hidden');
        }, 3000);
    }
}

function escapeGradeText(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
}

function renderGradesTable() {
    const tbody = document.getElementById('gradeInputTableBody');
    tbody.innerHTML = '';

    if (studentGradesData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="p-3 text-stone-500">No courses yet. Enroll using your professor\'s class code in Professor Templates.</td></tr>';
        return;
    }

    studentGradesData.forEach(item => {
        const tr = document.createElement('tr');
        tr.className = 'student-grade-row';
        const courseUrl = `course_scores.html?enrollment_id=${item.enrollmentId}`;
        let percentageText = '';
        if (Number.isFinite(item.percentage)) {
            percentageText = `${item.percentage.toFixed(2)}%`;
            if (item.gradeStatus === 'In Progress') {
                percentageText += ' earned so far';
                if (item.gradedWeight > 0) {
                    const enteredWorkPercentage = item.percentage / item.gradedWeight * 100;
                    percentageText = `${enteredWorkPercentage.toFixed(2)}% on entered work · ${item.gradedWeight}% of course weight covered`;
                }
            }
        }
        if (item.enrollmentId > 0) {
            tr.classList.add('cursor-pointer');
            tr.addEventListener('click', event => {
                if (!event.target.closest('a, button, input, select')) window.location.href = courseUrl;
            });
        }
        tr.innerHTML = `
            <td class="p-3 font-bold text-maroon-900">${item.enrollmentId > 0
                ? `<a href="${courseUrl}" class="underline underline-offset-4 decoration-maroon-200 hover:decoration-maroon-900">${escapeGradeText(item.subject)}</a>`
                : escapeGradeText(item.subject)}</td>
            <td class="p-3 font-medium">${escapeGradeText(item.title)}</td>
            <td class="p-3 font-bold">${item.units.toFixed(1)}</td>
            <td class="p-3">
                ${item.enrollmentId > 0 ? `
                <span class="font-bold text-maroon-900">${item.grade === null ? escapeGradeText(item.gradeStatus) : item.grade.toFixed(2)}</span>
                ${percentageText ? `<span class="block text-[10px] text-stone-500 mt-1">${percentageText}</span>` : ''}
                ` : `<input type="number" step="0.25" min="1.00" max="5.00" value="${item.grade === null ? '' : item.grade.toFixed(2)}" placeholder="Enter grade"
                       class="grade-input w-28 px-3 py-1.5 rounded-lg border border-stone-300 font-bold text-xs focus:border-maroon-800 outline-none"
                       data-id="${item.id}" data-units="${item.units}">`}
            </td>
            <td class="p-3">
                <select name="target_grade" required aria-label="Target grade for ${escapeGradeText(item.subject)}"
                    class="target-grade-input w-28 px-3 py-1.5 rounded-lg border border-stone-300 font-bold text-xs focus:border-maroon-800 outline-none"
                    data-id="${item.id}" ${item.enrollmentId > 0 ? `data-enrollment-id="${item.enrollmentId}"` : ''} ${item.isTermArchived ? 'disabled title="This term was archived by your professor."' : ''}>
                    ${window.studentDashboardData.targetGrades.map(grade =>
                        `<option value="${grade.toFixed(2)}" ${grade === item.target ? 'selected' : ''}>${grade.toFixed(2)}</option>`).join('')}
                </select>
            </td>
            <td class="p-3">
                ${renderStudentCourseStatus(item)}
            </td>
            <td class="p-3 text-center">
                <button type="button" aria-label="Remove ${escapeGradeText(item.subject)}" onclick="removeSubjectRow(${item.id})" ${item.isTermArchived ? 'disabled title="This term was archived by your professor."' : ''} class="text-rose-500 hover:text-rose-700 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-40">
                    ${item.isTermArchived ? '<i class="fa-solid fa-box-archive"></i>' : '<i class="fa-solid fa-trash-can"></i>'}
                </button>
            </td>
        `;
        tbody.appendChild(tr);

        const targetSelect = tr.querySelector('.target-grade-input');
        if (targetSelect) {
            targetSelect.addEventListener('change', () => handleTargetChange(item.id, targetSelect));
        }
    });
}

function renderStudentCourseStatus(item) {
    if (!Number.isFinite(item.grade)) {
        const statusDetails = {
            Incomplete: { label: 'Missing scores', tone: 'warning', icon: 'fa-circle-exclamation' },
            'In Progress': { label: 'In progress', tone: 'info', icon: 'fa-hourglass-half' },
            'Invalid weights': { label: 'Course setup issue', tone: 'warning', icon: 'fa-triangle-exclamation' }
        };
        const status = statusDetails[item.gradeStatus] ?? {
            label: item.gradeStatus || 'Grade missing',
            tone: 'warning',
            icon: 'fa-circle-exclamation'
        };
        return `<span class="student-status-badge" data-status="${status.tone}">
            <i class="fa-solid ${status.icon}" aria-hidden="true"></i>${escapeGradeText(status.label)}
        </span>`;
    }

    const hasTarget = Number.isFinite(item.target);
    const meetsTarget = hasTarget && item.grade <= item.target;
    const isPlEligible = item.grade <= 2.50;
    const targetStatus = hasTarget ? (meetsTarget ? 'safe' : 'risk') : 'info';
    const targetLabel = hasTarget ? (meetsTarget ? 'At target' : 'Needs attention') : 'Target unavailable';
    const targetIcon = hasTarget
        ? (meetsTarget ? 'fa-circle-check' : 'fa-triangle-exclamation')
        : 'fa-circle-question';
    return `<div class="flex flex-wrap items-center gap-1.5">
        <span class="student-status-badge" data-status="${targetStatus}">
            <i class="fa-solid ${targetIcon}" aria-hidden="true"></i>${targetLabel}
        </span>
        <span class="student-status-badge" data-status="${isPlEligible ? 'safe' : 'risk'}">
            <i class="fa-solid ${isPlEligible ? 'fa-circle-check' : 'fa-triangle-exclamation'}" aria-hidden="true"></i>
            ${isPlEligible ? 'PL Valid (≤ 2.50)' : 'PL Ineligible (> 2.50)'}
        </span>
    </div>`;
}

async function handleTargetChange(itemId, select) {
    const item = studentGradesData.find(course => course.id === itemId);
    if (!item) return;

    const previousTarget = item.target;
    const nextTarget = Number(select.value);
    item.target = nextTarget;

    if (item.enrollmentId <= 0) {
        recalculateGradesAndStats(false);
        renderStudentTrendChart();
        return;
    }

    let response;
    try {
        response = await API.put(`/enrollments/${item.enrollmentId}/target`, { targetGrade: nextTarget });
    } catch (error) {
        item.target = previousTarget;
        select.value = Number(previousTarget).toFixed(2);
        showStudentAlert(error.message, 'error');
        return;
    }

    const course = dashboardData.courses.find(candidate => candidate.enrollmentId === item.enrollmentId);
    if (course) course.target = nextTarget;
    if (!isValidStudentAnalytics(response.analytics)) {
        showStudentAlert('Target grade was saved, but updated analytics could not be loaded. Reload the dashboard to refresh the totals.', 'error');
        return;
    }

    dashboardData.analytics = response.analytics;
    renderStudentTrendChart();
    emitRbaContext();
    showStudentAlert('Target grade saved. The exam predictor will use this target.', 'success');
}

async function submitEnrollment(event) {
    event.preventDefault();
    const input = document.getElementById('templateCodeInput');
    const classCode = input.value.trim();
    if (!classCode) {
        showStudentAlert('Please enter a class code.', 'error');
        return;
    }

    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;

    try {
        const data = await API.post('/enrollments', { classCode });
        window.location.href = data.redirect || 'student_dashboard.html?enrolled=success#templates';
    } catch (error) {
        showStudentAlert(error.message, 'error');
        button.disabled = false;
    }
}

async function logoutStudent() {
    if (scholarshipRiskSessionKey) {
        try {
            sessionStorage.removeItem(scholarshipRiskSessionKey);
        } catch (error) {
            console.warn('Could not clear the scholarship alert session state.', error);
        }
    }

    await ProtectedPage.logout();
}

function renderStudentTrendChart() {
    const chartElement = document.getElementById('student_trend_chart');
    if (!chartElement || !dashboardData) return;

    renderStudentAnalyticsSummary();

    if (studentGradesData.length === 0) {
        const message = '<p class="flex min-h-[18rem] items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-stone-50 px-4 text-center text-sm text-stone-500">Enroll in a course to see your subject analytics.</p>';
        chartElement.innerHTML = message;
        document.getElementById('student_trend_chart_expanded').innerHTML = message;
        document.getElementById('expandStudentChartButton').disabled = true;
        return;
    }

    if (!window.google?.visualization) {
        const message = '<p class="flex min-h-[18rem] items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-stone-50 px-4 text-center text-sm text-stone-500">Loading subject analytics…</p>';
        chartElement.innerHTML = message;
        document.getElementById('student_trend_chart_expanded').innerHTML = message;
        document.getElementById('expandStudentChartButton').disabled = true;
        return;
    }

    const data = new google.visualization.DataTable();
    data.addColumn('string', 'Subject');
    data.addColumn('number', 'Current Grade');
    data.addColumn({ type: 'string', role: 'style' });
    data.addColumn('number', 'Target Grade');
    data.addColumn({ type: 'string', role: 'style' });

    const courses = [...studentGradesData].sort((a, b) => {
        if (a.grade === null && b.grade !== null) return 1;
        if (b.grade === null && a.grade !== null) return -1;
        return (a.grade ?? 0) - (b.grade ?? 0) || a.subject.localeCompare(b.subject);
    });

    courses.forEach(item => {
        const meetsTarget = Number.isFinite(item.grade)
            && Number.isFinite(item.target)
            && item.grade <= item.target;
        const currentGradeColor = meetsTarget ? '#b9e8c9' : '#f2bdc7';
        data.addRow([
            item.subject,
            item.grade,
            `color: ${currentGradeColor}`,
            item.target,
            'color: #f4d98f'
        ]);
    });

    const drawChart = element => {
        if (element === chartElement) trendChartRenderedWidth = element.clientWidth;
        const compact = element.clientWidth > 0 && element.clientWidth < 640;
        const options = {
            colors: ['#b9e8c9', '#f4d98f'],
            backgroundColor: 'transparent',
            fontName: 'Inter',
            fontSize: 11,
            bar: { groupWidth: '58%' },
            vAxis: {
                title: 'Grade',
                direction: -1,
                baseline: 5,
                viewWindow: { min: 1, max: 5 },
                ticks: [1, 2, 3, 5],
                textStyle: { color: '#57534e', fontSize: 10 },
                titleTextStyle: { color: '#57534e', fontSize: 10 },
                gridlines: { color: '#e7e5e4' },
                baselineColor: '#d6d3d1'
            },
            hAxis: {
                textStyle: { color: '#57534e', fontSize: compact ? 8 : 10 },
                slantedText: courses.length > (compact ? 3 : 5),
                slantedTextAngle: compact ? 45 : 35,
                baselineColor: '#d6d3d1'
            },
            legend: { position: 'none' },
            chartArea: { left: 48, top: 28, width: compact ? '82%' : '92%', height: compact ? '60%' : '66%' },
            tooltip: { trigger: 'focus' }
        };
        const chart = new google.visualization.ColumnChart(element);
        google.visualization.events.addListener(chart, 'ready', () => {
            const barColors = new Set([
                '#b9e8c9',
                '#f2bdc7',
                '#f4d98f',
                'rgb(185,232,201)',
                'rgb(242,189,199)',
                'rgb(244,217,143)'
            ]);
            element.querySelectorAll('svg rect').forEach(bar => {
                const fill = (bar.getAttribute('fill') || bar.style.fill || '')
                    .toLowerCase()
                    .replace(/\s+/g, '');
                if (barColors.has(fill)) {
                    bar.setAttribute('rx', '5');
                    bar.setAttribute('ry', '5');
                }
            });
        });
        chart.draw(data, options);
    };

    document.getElementById('expandStudentChartButton').disabled = false;
    drawChart(chartElement);

    if (document.getElementById('studentChartDialog').open) {
        const expandedChart = document.getElementById('student_trend_chart_expanded');
        drawChart(expandedChart);
    }
}

function renderStudentAnalyticsSummary() {
    const analytics = dashboardData.analytics;
    const aboveTarget = Math.max(0, analytics.finalizedSubjects - analytics.atOrWithinTarget);
    const awaitingGrades = Math.max(0, analytics.totalSubjects - analytics.finalizedSubjects);

    document.getElementById('studentAnalyticsGwa').textContent = analytics.currentGwa === null
        ? '--'
        : analytics.currentGwa.toFixed(2);
    document.getElementById('studentAnalyticsGwaNote').textContent = analytics.finalizedSubjects
        ? `Weighted across ${analytics.finalizedSubjects} finalized ${analytics.finalizedSubjects === 1 ? 'subject' : 'subjects'}`
        : 'No finalized subjects yet';
    document.getElementById('studentAnalyticsCompleted').textContent =
        `${analytics.finalizedSubjects} / ${analytics.totalSubjects}`;
    document.getElementById('studentAnalyticsOnTarget').textContent =
        `${analytics.atOrWithinTarget} / ${analytics.finalizedSubjects}`;
    const aboveTargetElement = document.getElementById('studentAnalyticsAboveTarget');
    aboveTargetElement.textContent = String(aboveTarget);
    aboveTargetElement.classList.toggle('text-rose-700', aboveTarget > 0);
    aboveTargetElement.classList.toggle('text-emerald-700', aboveTarget === 0);
    document.getElementById('studentAnalyticsNeedsAttentionNote').textContent = awaitingGrades
        ? `${awaitingGrades} ${awaitingGrades === 1 ? 'course still needs' : 'courses still need'} scores`
        : aboveTarget > 0
            ? 'Review your course targets'
            : analytics.totalSubjects
                ? 'All finalized courses meet targets'
                : 'No enrolled courses yet';

    renderStudentCourseStatusSummary();
}

function renderStudentCourseStatusSummary() {
    const counts = dashboardData.courses.reduce((summary, course) => {
        if (course.gradeStatus === 'Incomplete') summary.missingScores += 1;
        if (course.gradeStatus === 'In Progress') summary.inProgress += 1;
        if (course.gradeStatus === 'Invalid weights') summary.setupIssues += 1;
        return summary;
    }, { missingScores: 0, inProgress: 0, setupIssues: 0 });
    const statusSummary = document.getElementById('studentCourseStatusSummary');
    const items = [
        {
            count: counts.missingScores,
            tone: 'warning',
            icon: 'fa-circle-exclamation',
            label: counts.missingScores === 1 ? 'course needs scores' : 'courses need scores'
        },
        {
            count: counts.inProgress,
            tone: 'info',
            icon: 'fa-hourglass-half',
            label: counts.inProgress === 1 ? 'course in progress' : 'courses in progress'
        },
        {
            count: counts.setupIssues,
            tone: 'warning',
            icon: 'fa-triangle-exclamation',
            label: counts.setupIssues === 1 ? 'course setup issue' : 'course setup issues'
        }
    ].filter(item => item.count > 0);

    statusSummary.replaceChildren(...items.map(item => {
        const badge = document.createElement('span');
        badge.className = 'student-status-badge';
        badge.dataset.status = item.tone;
        const icon = document.createElement('i');
        icon.className = `fa-solid ${item.icon}`;
        icon.setAttribute('aria-hidden', 'true');
        badge.append(icon, document.createTextNode(`${item.count} ${item.label}`));
        return badge;
    }));
    statusSummary.hidden = items.length === 0;
}

function initializeAddCourseDialog() {
    const dialog = document.getElementById('add-course-dialog');
    const form = document.getElementById('add-course-form');
    const codeInput = document.getElementById('add-course-code');
    const titleInput = document.getElementById('add-course-title');
    const unitsInput = document.getElementById('add-course-units');
    const error = document.getElementById('add-course-error');

    form.addEventListener('submit', event => {
        event.preventDefault();
        error.textContent = '';

        const code = codeInput.value.trim();
        if (!code) {
            error.textContent = 'Enter a course code.';
            codeInput.focus();
            return;
        }

        const title = titleInput.value.trim();
        if (!title) {
            error.textContent = 'Enter a course title.';
            titleInput.focus();
            return;
        }

        const units = Number(unitsInput.value.trim());
        if (!Number.isFinite(units) || units <= 0 || units > 99.9 || Math.round(units * 10) / 10 !== units) {
            error.textContent = 'Enter a positive unit value up to 99.9, with at most one decimal place.';
            unitsInput.focus();
            return;
        }

        studentGradesData.push({
            id: Date.now(), subject: code.toUpperCase(), title, grade: null,
            gradeStatus: 'Not entered', target: window.studentDashboardData.targetGrades[0], units
        });
        form.reset();
        dialog.close();
        recalculateGradesAndStats(false);
    });

    document.getElementById('cancel-add-course').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close();
    });
}

window.addSubjectRow = function () {
    const dialog = document.getElementById('add-course-dialog');
    document.getElementById('add-course-form').reset();
    document.getElementById('add-course-error').textContent = '';
    dialog.showModal();
    document.getElementById('add-course-code').focus();
};

window.removeSubjectRow = async function (id) {
    const course = studentGradesData.find(item => item.id === id);
    if (!course) return;
    if (course.isTermArchived) {
        showStudentAlert('This course term was archived by your professor and cannot be removed.', 'error');
        return;
    }

    if (course.enrollmentId > 0) {
        if (!confirm("Unenroll from this course? It will also be removed from your enrolled professor templates.")) return;

        try {
            await API.delete(`/enrollments/${course.enrollmentId}`);
            studentGradesData = studentGradesData.filter(item => item.id !== id);
            dashboardData.courses = dashboardData.courses.filter(item => item.enrollmentId !== course.enrollmentId);
            window.studentDashboardData.enrolledCourses = dashboardData.courses;
            renderEnrolledTemplates();
            recalculateGradesAndStats(false);
            emitRbaContext();
            showStudentAlert('Course removed from your enrollments.', 'success');
        } catch (error) {
            showStudentAlert(error.message, 'error');
        }
        return;
    }

    if (!confirm("Remove this manually added course from your tracker?")) return;
    studentGradesData = studentGradesData.filter(item => item.id !== id);
    recalculateGradesAndStats(false);
};
