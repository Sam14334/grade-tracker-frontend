function initializeSemesterArchive(role, onChange, loadActiveCourses) {
    const pane = document.getElementById('tab-content-archive');
    const sessionStatus = document.getElementById('archive-session-status');
    const archiveButton = document.getElementById('archive-active-term');
    const archiveButtonLabel = document.getElementById('archive-active-term-label');
    const archiveRecords = document.getElementById('archive-records');
    const archiveDialog = document.getElementById('archive-term-dialog');
    const archiveForm = document.getElementById('archive-term-form');
    const archiveNameInput = document.getElementById('archive-term-name');
    const archiveScope = document.getElementById('archive-scope');
    const archiveSelection = document.getElementById('archive-selection');
    const archiveCourseList = document.getElementById('archive-course-list');
    const archiveError = document.getElementById('archive-term-error');
    const archiveSubmit = document.getElementById('archive-term-submit');
    const restoreConfirmationDialog = document.getElementById('archive-confirm-dialog');
    const restoreConfirmationMessage = document.getElementById('archive-confirm-message');
    const restoreConfirmationSubmit = restoreConfirmationDialog.querySelector('[data-accept-archive-confirmation]');
    const isStudent = role === 'student';
    let archiveLoaded = false;
    let archiveRequest;
    let professorHolds = '';
    let resolveRestoreConfirmation;

    function confirmRestore(message, partialRestore) {
        restoreConfirmationMessage.textContent = message;
        restoreConfirmationSubmit.textContent = partialRestore ? 'Restore Available Courses' : 'Restore Term';
        restoreConfirmationDialog.showModal();
        restoreConfirmationDialog.querySelector('[data-cancel-archive-confirmation]').focus();
        return new Promise(resolve => {
            resolveRestoreConfirmation = resolve;
        });
    }

    function finishRestoreConfirmation(confirmed) {
        if (!restoreConfirmationDialog.open) return;
        restoreConfirmationDialog.close();
        const resolve = resolveRestoreConfirmation;
        resolveRestoreConfirmation = undefined;
        resolve?.(confirmed);
    }

    restoreConfirmationDialog.addEventListener('close', () => {
        const resolve = resolveRestoreConfirmation;
        resolveRestoreConfirmation = undefined;
        resolve?.(false);
    });
    restoreConfirmationDialog.querySelector('[data-cancel-archive-confirmation]')
        .addEventListener('click', () => finishRestoreConfirmation(false));
    restoreConfirmationSubmit.addEventListener('click', () => finishRestoreConfirmation(true));
    restoreConfirmationDialog.addEventListener('click', event => {
        if (event.target === restoreConfirmationDialog) finishRestoreConfirmation(false);
    });

    function show() {
        if (archiveRequest || (archiveLoaded && !isStudent)) return;

        if (!archiveLoaded) sessionStatus.textContent = 'Loading archived terms…';
        archiveRequest = loadArchivedTerms().then(async semesters => {
            if (!archiveLoaded) {
                archiveLoaded = true;
                archiveButton.disabled = false;
                archiveButtonLabel.textContent = 'Archive Active Term';
                sessionStatus.textContent = '';
            }
            if (!isStudent) return;

            const holds = semesters.flatMap(semester => semester.courses || [])
                .filter(course => course.restoreBlockedReason === 'professor_archive')
                .map(course => course.enrollmentId)
                .sort()
                .join(',');
            if (holds === professorHolds) return;

            try {
                await onChange();
                professorHolds = holds;
            } catch {
                sessionStatus.textContent = 'The archive loaded, but active courses could not refresh. Reload this page to update them.';
            }
        }).catch(error => {
            if (error.status === 401) {
                window.location.replace('index.html');
                return;
            }
            sessionStatus.textContent = `Could not load your archive. ${error.message || 'Open the tab again to retry.'}`;
        }).finally(() => {
            archiveRequest = undefined;
        });
    }

    function hide() {
        if (archiveDialog.open) archiveDialog.close();
    }

    async function loadArchivedTerms() {
        const archivePath = isStudent ? '/student/archive' : '/professor/archive';
        const archiveData = await window.API.get(archivePath);
        if (!Array.isArray(archiveData.semesters)) {
            throw new Error('The archive service returned invalid data.');
        }
        renderArchive(archiveData.semesters);
        return archiveData.semesters;
    }

    function renderArchive(archivedSemesters) {
        const archivedCourses = archivedSemesters.flatMap(semester => semester.courses || []);
        document.getElementById('archive-stat-terms').textContent = String(archivedSemesters.length);
        document.getElementById('archive-stat-courses').textContent = String(archivedCourses.length);
        document.getElementById('archive-stat-restorable').textContent = isStudent
            ? String(archivedCourses.filter(course => course.canRestore).length)
            : String(archivedCourses.reduce((total, course) => total + (course.snapshot?.course?.students?.length || 0), 0));

        archiveRecords.replaceChildren();
        if (archivedSemesters.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'rounded-xl border border-dashed border-stone-300 bg-white p-5 text-sm text-stone-500';
            empty.textContent = 'No archived terms yet.';
            archiveRecords.appendChild(empty);
            return;
        }

        archivedSemesters.forEach(semester => archiveRecords.appendChild(renderSemester(semester)));
    }

    function renderSemester(semester) {
        const card = document.createElement('article');
        card.className = 'overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm';

        const header = document.createElement('div');
        header.className = 'flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 p-4';
        const titleBlock = document.createElement('div');
        const title = document.createElement('h3');
        title.className = 'font-bold text-slate-900';
        title.textContent = semester.name;
        const date = document.createElement('p');
        date.className = 'mt-1 text-xs text-stone-500';
        date.textContent = `Archived ${formatArchiveDate(semester.archivedAt)}`;
        titleBlock.append(title, date);

        const restoreButton = document.createElement('button');
        restoreButton.type = 'button';
        restoreButton.className = 'rounded-lg bg-stone-100 px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-200 disabled:cursor-not-allowed disabled:opacity-50';
        restoreButton.disabled = !semester.courses?.some(course => course.canRestore);
        const partialRestore = isStudent && !restoreButton.disabled && semester.courses.some(course => !course.canRestore);
        restoreButton.textContent = partialRestore ? 'Restore Available Courses' : 'Restore Term';
        restoreButton.addEventListener('click', () => restoreSemester(semester, restoreButton));
        header.append(titleBlock, restoreButton);

        const courses = document.createElement('div');
        courses.className = 'space-y-3 p-4';
        (semester.courses || []).forEach(archive => courses.appendChild(renderArchivedCourse(archive, semester.name)));
        card.append(header, courses);
        return card;
    }

    function renderArchivedCourse(archive, semesterName) {
        const course = archive.snapshot?.course || {};
        const card = document.createElement('details');
        card.setAttribute('name', 'archived-course');
        card.className = 'archive-course rounded-xl border border-stone-200 bg-stone-50';
        const summary = document.createElement('summary');
        summary.className = 'cursor-pointer p-3 text-sm font-bold text-maroon-900';
        const heading = document.createElement('h4');
        heading.className = 'inline';
        heading.textContent = `${course.code || 'Course'} · ${course.title || 'Untitled course'}`;
        if (isStudent && archive.restoreBlockedReason) {
            const reason = document.createElement('span');
            reason.className = 'block mt-1 text-xs font-medium text-stone-600';
            if (archive.restoreBlockedReason === 'professor_archive') {
                const professorTerm = archive.professorArchiveTermName;
                const label = professorTerm && professorTerm !== semesterName
                    ? `Archived by your professor under “${professorTerm}”.`
                    : 'Archived by your professor.';
                reason.textContent = `${label} Only your professor can reopen this class.`;
            } else {
                reason.textContent = 'This enrollment is no longer available to restore.';
            }
            heading.appendChild(reason);
        }
        summary.appendChild(heading);

        const content = document.createElement('div');
        content.className = 'overflow-x-auto px-3 pb-4';
        const disclosureBody = document.createElement('div');
        disclosureBody.className = 'archive-course-body';
        disclosureBody.appendChild(content);
        const details = document.createElement('p');
        details.className = 'text-xs text-stone-600';
        content.appendChild(details);
        card.append(summary, disclosureBody);
        if (isStudent) {
            const result = archive.snapshot?.result ?? course.result;
            const grade = result?.grade;
            const status = result?.status || 'Not available';
            details.textContent = `${Number(course.units || 0).toFixed(1)} units · Final grade: ${formatGrade(grade)} · ${status}`;
            content.appendChild(renderGradeBreakdown(result));
            return card;
        }

        const students = Array.isArray(course.students) ? course.students : [];
        details.textContent = `${students.length} ${students.length === 1 ? 'student' : 'students'} · ${Number(course.components?.length || 0)} grading components`;
        if (students.length > 0) {
            const tables = document.createElement('div');
            tables.className = 'archive-student-tables';
            if (students.length > 12) {
                const middle = Math.ceil(students.length / 2);
                tables.append(
                    renderStudentTable(students.slice(0, middle), `Students 1–${middle}`),
                    renderStudentTable(students.slice(middle), `Students ${middle + 1}–${students.length}`),
                );
            } else {
                tables.appendChild(renderStudentTable(students, 'Student grades'));
            }
            content.appendChild(tables);
        }
        return card;
    }

    function renderGradeBreakdown(result) {
        const breakdown = document.createElement('div');
        breakdown.className = 'archive-grade-breakdown text-xs text-stone-700';
        const components = result?.componentResults || [];
        for (const [period, label] of [['midterms', 'Midterms'], ['finals', 'Finals']]) {
            const grade = result?.periods?.[period];
            const categories = components.filter(component => component.period === period);
            if (!grade && !categories.length) continue;

            const section = document.createElement('section');
            const heading = document.createElement('h5');
            heading.className = 'font-semibold text-slate-900';
            const percentage = grade?.percentage == null ? '' : ` · ${formatGrade(grade.percentage)}%`;
            const status = grade?.status ? ` · ${grade.status}` : '';
            heading.textContent = `${label} · Grade: ${formatGrade(grade?.grade)}${percentage}${status}`;
            section.appendChild(heading);

            const list = document.createElement('ul');
            list.className = 'mt-1 space-y-1';
            for (const component of categories) {
                const item = document.createElement('li');
                item.className = 'archive-grade-component';
                const hasAssessments = component.assessments?.length > 0;
                const row = document.createElement(hasAssessments ? 'summary' : 'div');
                row.className = 'archive-grade-row';
                const summary = document.createElement('span');
                const name = document.createElement('strong');
                name.textContent = component.name;
                const meta = document.createElement('span');
                meta.className = 'block text-stone-600';
                const points = component.max > 0 ? ` · ${component.score} / ${component.max}` : '';
                meta.textContent = `${component.weight}% of period${points}`;
                summary.append(name, meta);
                row.appendChild(summary);

                const score = document.createElement('span');
                if (Number.isFinite(component.percentage)) {
                    score.className = 'archive-grade-percent';
                    score.textContent = `${component.percentage.toFixed(1)}%`;
                    const bar = document.createElement('meter');
                    bar.className = 'rba-meter';
                    bar.max = 100;
                    bar.value = component.percentage;
                    bar.setAttribute('aria-label', `${label} ${component.name} score`);
                    row.append(score, bar);
                } else {
                    score.className = 'text-stone-600';
                    score.textContent = 'No scores saved';
                    row.appendChild(score);
                }
                if (hasAssessments) {
                    const disclosure = document.createElement('details');
                    row.classList.add('archive-grade-toggle');
                    const assessments = document.createElement('ul');
                    assessments.className = 'archive-grade-assessments text-stone-600';
                    for (const assessment of component.assessments) {
                        const entry = document.createElement('li');
                        entry.textContent = `${assessment.title} · ${assessment.score} / ${assessment.max}`;
                        assessments.appendChild(entry);
                    }
                    disclosure.append(row, assessments);
                    item.appendChild(disclosure);
                } else {
                    item.appendChild(row);
                }
                list.appendChild(item);
            }
            if (categories.length) section.appendChild(list);
            breakdown.appendChild(section);
        }
        if (!breakdown.childElementCount) breakdown.textContent = 'Grade breakdown unavailable for this archive.';
        return breakdown;
    }

    function renderStudentTable(students, label) {
        const table = document.createElement('table');
        table.className = 'w-full text-left text-xs';
        table.setAttribute('aria-label', label);
        const thead = document.createElement('thead');
        thead.className = 'text-[10px] uppercase tracking-wide text-stone-500';
        const headerRow = document.createElement('tr');
        for (const column of ['Student', 'Final grade', 'Status']) {
            const th = document.createElement('th');
            th.scope = 'col';
            th.className = 'px-2 py-1';
            th.textContent = column;
            headerRow.appendChild(th);
        }
        thead.appendChild(headerRow);
        const tbody = document.createElement('tbody');
        tbody.className = 'divide-y divide-stone-200';
        for (const student of students) {
            const row = document.createElement('tr');
            for (const value of [student.student || 'Student', formatGrade(student.grade), student.status || 'Not available']) {
                const td = document.createElement('td');
                td.className = 'px-2 py-2 text-stone-700';
                td.textContent = value;
                row.appendChild(td);
            }
            tbody.appendChild(row);
        }
        table.append(thead, tbody);
        return table;
    }

    function formatArchiveDate(value) {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? 'date unavailable' : date.toLocaleDateString();
    }

    function formatGrade(value) {
        return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
            ? Number(value).toFixed(2)
            : '—';
    }

    function updateArchiveScope() {
        if (!archiveScope || !archiveSelection) return;
        const selected = archiveScope.value === 'selected';
        archiveSelection.hidden = !selected;
        archiveSubmit.textContent = selected
            ? (isStudent ? 'Archive Selected Courses' : 'Archive Selected Classes')
            : 'Archive Semester';
        archiveError.textContent = '';
    }

    async function openArchiveDialog() {
        archiveForm.reset();
        updateArchiveScope();
        sessionStatus.textContent = '';
        if (archiveCourseList) archiveCourseList.textContent = 'Loading active courses…';
        archiveDialog.showModal();
        archiveNameInput.focus();

        if (!archiveCourseList) return;
        try {
            const courses = await loadActiveCourses();
            archiveCourseList.replaceChildren();
            for (const course of courses) {
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.name = 'courseId';
                checkbox.value = isStudent ? course.enrollmentId : course.id;

                const label = document.createElement('label');
                label.className = 'flex items-center gap-2 py-1';
                const classCode = course.classCode ? ` (${course.classCode})` : '';
                label.append(checkbox, `${course.code} — ${course.title}${classCode}`);
                archiveCourseList.append(label);
            }
            if (!courses.length) archiveCourseList.textContent = 'No active courses to select.';
        } catch {
            archiveCourseList.textContent = 'Could not load active courses. Reopen this dialog to retry.';
        }
    }

    async function archiveActiveTerm(event) {
        event.preventDefault();
        if (archiveSubmit.disabled) return;

        const semesterName = archiveNameInput.value.trim();
        if (!semesterName) {
            archiveError.textContent = 'Enter a term name.';
            archiveNameInput.focus();
            return;
        }

        const payload = { semesterName };
        if (archiveScope?.value === 'selected') {
            const selectedIds = new FormData(archiveForm).getAll('courseId').map(Number);
            if (!selectedIds.length) {
                archiveError.textContent = isStudent ? 'Select at least one course.' : 'Select at least one class.';
                return;
            }
            payload[isStudent ? 'enrollmentIds' : 'templateIds'] = selectedIds;
        }

        archiveSubmit.disabled = true;
        archiveButton.disabled = true;
        archiveError.textContent = '';
        sessionStatus.textContent = 'Archiving…';
        let archived = false;
        try {
            const path = isStudent ? '/student/semesters/archive' : '/professor/semesters/archive';
            const result = await window.API.post(path, payload);
            archived = true;
            archiveDialog.close();
            await refreshAfterChange();
            const count = result.courses.length;
            const items = isStudent ? (count === 1 ? 'course' : 'courses') : (count === 1 ? 'class' : 'classes');
            sessionStatus.textContent = `Archived ${count} ${items} as “${semesterName}”.`;
        } catch (error) {
            if (archived) {
                sessionStatus.textContent = `Archive saved, but some data could not refresh: ${error.message || 'reload this page.'}`;
            } else {
                archiveError.textContent = error.message || 'Could not archive this term. Please try again.';
                sessionStatus.textContent = '';
            }
        } finally {
            archiveButton.disabled = false;
            archiveSubmit.disabled = false;
        }
    }

    async function restoreSemester(semester, button) {
        const unavailable = isStudent ? semester.courses.filter(course => !course.canRestore).length : 0;
        const confirmation = unavailable > 0
            ? `Restore available courses from “${semester.name}”? ${unavailable} ${unavailable === 1 ? 'course' : 'courses'} will stay archived.`
            : `Restore “${semester.name}” to your active ${isStudent ? 'courses' : 'classes'}?`;
        if (!await confirmRestore(confirmation, unavailable > 0)) return;

        button.disabled = true;
        sessionStatus.textContent = 'Restoring term…';
        let restored = false;
        try {
            const path = isStudent ? '/student/semesters/restore' : '/professor/semesters/restore';
            const result = await window.API.post(path, { semesterName: semester.name });
            restored = true;
            await refreshAfterChange();
            if (isStudent && Number.isInteger(result?.restoredCourses)) {
                const { restoredCourses, blockedCourses = 0 } = result;
                const summary = `Restored ${restoredCourses} ${restoredCourses === 1 ? 'course' : 'courses'} from “${semester.name}”.`;
                const blocked = blockedCourses === 1 ? 'course remains' : 'courses remain';
                sessionStatus.textContent = blockedCourses > 0
                    ? `${summary} ${blockedCourses} ${blocked} archived by your professor.`
                    : summary;
            } else {
                sessionStatus.textContent = `Restored “${semester.name}”.`;
            }
        } catch (error) {
            let message = restored
                ? `Term restored, but some data could not refresh: ${error.message || 'reload this page.'}`
                : (error.message || 'Could not restore this term. Please try again.');
            if (isStudent && error.status === 409 && error.data?.restoreBlockedReason === 'professor_archive') {
                try {
                    await loadArchivedTerms();
                } catch {
                    message += ' Reload this page to see the latest restore options.';
                }
            } else {
                button.disabled = !semester.courses?.some(course => course.canRestore);
            }
            sessionStatus.textContent = message;
        }
    }

    async function refreshAfterChange() {
        const results = await Promise.allSettled([loadArchivedTerms(), onChange()]);
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
    }

    archiveButton.addEventListener('click', openArchiveDialog);
    if (archiveScope) archiveScope.addEventListener('change', updateArchiveScope);
    archiveForm.addEventListener('submit', archiveActiveTerm);
    archiveDialog.querySelector('[data-close-archive-dialog]').addEventListener('click', () => archiveDialog.close());

    return { show, hide };
}
