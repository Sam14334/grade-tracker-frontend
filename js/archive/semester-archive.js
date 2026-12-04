function initializeSemesterArchive(role, onChange) {
    const pane = document.getElementById('tab-content-archive');
    const sessionStatus = document.getElementById('archive-session-status');
    const archiveButton = document.getElementById('archive-active-term');
    const archiveButtonLabel = document.getElementById('archive-active-term-label');
    const archiveRecords = document.getElementById('archive-records');
    const archiveDialog = document.getElementById('archive-term-dialog');
    const archiveForm = document.getElementById('archive-term-form');
    const archiveNameInput = document.getElementById('archive-term-name');
    const archiveCourseList = document.getElementById('archive-term-course-list');
    const archiveError = document.getElementById('archive-term-error');
    const archiveSubmit = document.getElementById('archive-term-submit');
    const isStudent = role === 'student';
    let initialLoad;

    function show() {
        if (initialLoad) return;

        sessionStatus.textContent = 'Loading archived terms…';
        initialLoad = loadArchivedTerms().then(() => {
            archiveButton.disabled = false;
            archiveButtonLabel.textContent = 'Archive Active Term';
            sessionStatus.textContent = '';
        }).catch(error => {
            initialLoad = undefined;
            if (error.status === 401) {
                window.location.replace('index.html');
                return;
            }
            sessionStatus.textContent = `Could not load your archive. ${error.message || 'Open the tab again to retry.'}`;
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
        const title = document.createElement('h2');
        title.className = 'font-bold text-slate-900';
        title.textContent = semester.name;
        const date = document.createElement('p');
        date.className = 'mt-1 text-xs text-stone-500';
        date.textContent = `Archived ${formatArchiveDate(semester.archivedAt)}`;
        titleBlock.append(title, date);

        const restoreButton = document.createElement('button');
        restoreButton.type = 'button';
        restoreButton.className = 'rounded-lg bg-stone-100 px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-200 disabled:cursor-not-allowed disabled:opacity-50';
        restoreButton.textContent = 'Restore Term';
        restoreButton.disabled = !semester.courses?.some(course => course.canRestore);
        restoreButton.addEventListener('click', () => restoreSemester(semester, restoreButton));
        header.append(titleBlock, restoreButton);

        const courses = document.createElement('div');
        courses.className = 'space-y-3 p-4';
        (semester.courses || []).forEach(archive => courses.appendChild(renderArchivedCourse(archive)));
        card.append(header, courses);
        return card;
    }

    function renderArchivedCourse(archive) {
        const course = archive.snapshot?.course || {};
        const card = document.createElement('section');
        card.className = 'rounded-xl border border-stone-200 bg-stone-50 p-3';
        const heading = document.createElement('h3');
        heading.className = 'text-sm font-bold text-maroon-900';
        heading.textContent = `${course.code || 'Course'} · ${course.title || 'Untitled course'}`;

        const details = document.createElement('p');
        details.className = 'mt-1 text-xs text-stone-600';
        if (isStudent) {
            const grade = course.result?.grade;
            const status = course.result?.status || 'Not available';
            details.textContent = `${Number(course.units || 0).toFixed(1)} units · Final grade: ${formatGrade(grade)} · ${status}`;
            card.append(heading, details);
            return card;
        }

        const students = Array.isArray(course.students) ? course.students : [];
        details.textContent = `${students.length} ${students.length === 1 ? 'student' : 'students'} · ${Number(course.components?.length || 0)} grading components`;
        card.append(heading, details);
        if (students.length > 0) {
            const table = document.createElement('table');
            table.className = 'mt-3 w-full text-left text-xs';
            const thead = document.createElement('thead');
            thead.className = 'text-[10px] uppercase tracking-wide text-stone-500';
            const headerRow = document.createElement('tr');
            ['Student', 'Final grade', 'Status'].forEach(label => {
                const th = document.createElement('th');
                th.scope = 'col';
                th.className = 'px-2 py-1';
                th.textContent = label;
                headerRow.appendChild(th);
            });
            thead.appendChild(headerRow);
            const tbody = document.createElement('tbody');
            tbody.className = 'divide-y divide-stone-200';
            students.forEach(student => {
                const row = document.createElement('tr');
                [student.student || 'Student', formatGrade(student.grade), student.status || 'Not available']
                    .forEach(value => {
                        const td = document.createElement('td');
                        td.className = 'px-2 py-2 text-stone-700';
                        td.textContent = value;
                        row.appendChild(td);
                    });
                tbody.appendChild(row);
            });
            table.append(thead, tbody);
            card.appendChild(table);
        }
        return card;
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

    async function loadActiveCourses() {
        const activePath = isStudent ? '/student/dashboard' : '/professor/standings';
        const activeData = await window.API.get(activePath);
        if (!Array.isArray(activeData.courses)) {
            throw new Error('The active course list returned invalid data.');
        }
        if (isStudent) window.API.setCsrfToken(activeData.csrfToken);
        return activeData.courses.filter(course => {
            const id = Number(isStudent ? course.enrollmentId : course.id);
            return Number.isInteger(id) && id > 0;
        });
    }

    async function openArchiveDialog() {
        const kind = isStudent ? 'courses' : 'classes';
        archiveButton.disabled = true;
        archiveButtonLabel.textContent = `Loading active ${kind}…`;
        sessionStatus.textContent = '';

        let activeCourses;
        try {
            activeCourses = await loadActiveCourses();
        } catch (error) {
            if (error.status === 401) {
                window.location.replace('index.html');
                return;
            }
            sessionStatus.textContent = `Could not load active ${kind}. ${error.message || 'Please try again.'}`;
            return;
        } finally {
            archiveButton.disabled = false;
            archiveButtonLabel.textContent = 'Archive Active Term';
        }

        if (pane.classList.contains('hidden')) return;

        if (activeCourses.length === 0) {
            sessionStatus.textContent = `No active ${kind} to archive.`;
            return;
        }

        archiveForm.reset();
        archiveError.textContent = '';
        archiveCourseList.replaceChildren();
        activeCourses.forEach(course => {
            const id = isStudent ? course.enrollmentId : course.id;
            const label = document.createElement('label');
            label.className = 'flex cursor-pointer items-start gap-2 text-xs text-stone-700';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.name = 'archive-course';
            checkbox.value = String(id);
            checkbox.checked = true;
            checkbox.className = 'mt-0.5 accent-maroon-900';
            const text = document.createElement('span');
            const code = course.code || 'Course';
            const title = course.title || 'Untitled course';
            text.textContent = isStudent
                ? `${code} · ${title} (${Number(course.units || 0).toFixed(1)} units)`
                : `${code} · ${title} (${course.students?.length || 0} students)`;
            label.append(checkbox, text);
            archiveCourseList.appendChild(label);
        });
        archiveDialog.showModal();
        archiveNameInput.focus();
    }

    async function archiveSelectedTerm(event) {
        event.preventDefault();
        if (!archiveForm.reportValidity()) return;

        const semesterName = archiveNameInput.value.trim();
        const selectedIds = [...archiveCourseList.querySelectorAll('input[name="archive-course"]:checked')]
            .map(input => Number(input.value));
        if (!semesterName || selectedIds.length === 0) {
            archiveError.textContent = 'Enter a term name and select at least one course or class.';
            return;
        }

        archiveSubmit.disabled = true;
        archiveButton.disabled = true;
        archiveError.textContent = '';
        sessionStatus.textContent = 'Archiving selected courses…';
        let archived = false;
        try {
            const path = isStudent ? '/student/semesters/archive' : '/professor/semesters/archive';
            const payload = isStudent
                ? { semesterName, enrollmentIds: selectedIds }
                : { semesterName, templateIds: selectedIds };
            await window.API.post(path, payload);
            archived = true;
            archiveDialog.close();
            await refreshAfterChange();
            sessionStatus.textContent = `Archived ${selectedIds.length} ${isStudent ? 'course' : 'class'}${selectedIds.length === 1 ? '' : 'es'} as “${semesterName}”.`;
        } catch (error) {
            if (archived) {
                sessionStatus.textContent = `Term archived, but some data could not refresh: ${error.message || 'reload this page.'}`;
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
        if (!window.confirm(`Restore “${semester.name}” to your active ${isStudent ? 'courses' : 'classes'}?`)) return;

        button.disabled = true;
        sessionStatus.textContent = 'Restoring term…';
        let restored = false;
        try {
            const path = isStudent ? '/student/semesters/restore' : '/professor/semesters/restore';
            await window.API.post(path, { semesterName: semester.name });
            restored = true;
            await refreshAfterChange();
            sessionStatus.textContent = `Restored “${semester.name}”.`;
        } catch (error) {
            sessionStatus.textContent = restored
                ? `Term restored, but some data could not refresh: ${error.message || 'reload this page.'}`
                : (error.message || 'Could not restore this term. Please try again.');
            button.disabled = !semester.courses?.some(course => course.canRestore);
        }
    }

    async function refreshAfterChange() {
        const results = await Promise.allSettled([loadArchivedTerms(), onChange()]);
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
    }

    archiveButton.addEventListener('click', openArchiveDialog);
    archiveForm.addEventListener('submit', archiveSelectedTerm);
    archiveDialog.querySelector('[data-close-archive-dialog]').addEventListener('click', () => archiveDialog.close());

    return { show, hide };
}
