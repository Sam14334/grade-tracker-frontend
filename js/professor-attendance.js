(() => {
    const DAY_POINTS = { P: 1, L: 0.5, E: 1, A: 0 };
    const MAX_FILE_SIZE = 2 * 1024 * 1024;
    const MAX_IMPORT_ROWS = 500;
    const STATUS_COLORS = {
        Ready: 'bg-emerald-100 text-emerald-800',
        Skipped: 'bg-stone-100 text-stone-700',
        Unmatched: 'bg-amber-100 text-amber-900',
        Invalid: 'bg-rose-100 text-rose-800'
    };
    const SAMPLE_STUDENTS = [
        { email: 'student1@example.test', name: 'Sample Student 1' },
        { email: 'student2@example.test', name: 'Sample Student 2' }
    ];
    const text = value => String(value ?? '').trim();
    const escapeSheetText = value => /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
    // The space makes the escape distinguishable from a literal apostrophe in an email.
    const escapeEmail = email => /^[=+\-@]/.test(email) ? "' " + email : email;

    function buildTemplateRows({ students, totalSessions }) {
        const headers = ['Student Email', 'Student Name', ...Array.from({ length: totalSessions }, (_, i) => 'Day ' + (i + 1)),
            'Sessions Attended', 'Total Sessions', 'Attendance %'];
        const roster = students.length ? students : SAMPLE_STUDENTS;
        return [headers, ...roster.map(student => [
            escapeEmail(text(student.email)), escapeSheetText(text(student.name)),
            ...Array(totalSessions + 3).fill(null)
        ])];
    }

    function buildAttendanceWorkbook({ students, totalSessions, period, course, component }) {
        const { utils } = window.XLSX;
        const rows = buildTemplateRows({ students, totalSessions });
        const sheet = utils.aoa_to_sheet(rows);
        for (let index = 1; index < rows.length; index++) {
            const row = index + 1;
            const days = 'C' + row + ':' + utils.encode_col(totalSessions + 1) + row;
            const attended = utils.encode_cell({ r: index, c: totalSessions + 2 });
            const total = utils.encode_cell({ r: index, c: totalSessions + 3 });
            const percentage = utils.encode_cell({ r: index, c: totalSessions + 4 });
            sheet[attended] = { t: 'n', f: 'IF(COUNTA(' + days + ')=0,"",COUNTIF(' + days + ',"P")+0.5*COUNTIF(' + days + ',"L")+COUNTIF(' + days + ',"E"))' };
            sheet[total] = { t: 'n', f: 'IF(COUNTA(' + days + ')=0,' + totalSessions + ',COUNTA(' + days + '))' };
            sheet[percentage] = { t: 'n', f: 'IF(' + attended + '="","",' + attended + '/' + total + ')', z: '0.00%' };
        }
        const instructions = utils.aoa_to_sheet([
            ['Course', course ? course.code + ' · ' + course.title : 'Sample roster'],
            ['Grading Period', period === 'finals' ? 'Finals' : 'Midterms'],
            ['Component', component ? component.name + ' (' + component.weight + '%)' : 'Attendance'],
            ['Generated', new Date().toISOString()],
            ['Code', 'Points'],
            ['P · Present', 1], ['L · Late', 0.5], ['E · Excused', 1], ['A · Absent', 0],
            ['Leave unused days blank. Extra days can go before Sessions Attended or use a numbered day header.'],
            ['Upload the Attendance sheet and review the preview before importing. Blank rows keep existing scores.']
        ]);
        const book = utils.book_new();
        utils.book_append_sheet(book, sheet, 'Attendance');
        utils.book_append_sheet(book, instructions, 'Instructions');
        return book;
    }

    function resolveColumnMap(headers) {
        const known = new Map([
            ['student email', 'email'], ['student name', 'name'], ['sessions attended', 'attended'],
            ['total sessions', 'total'], ['attendance %', 'percentage']
        ]);
        const normalized = headers.map(header => text(header).toLowerCase().replace(/\s+/g, ' '));
        const map = { email: -1, name: -1, attended: -1, total: -1, percentage: -1, days: [] };
        normalized.forEach((header, index) => {
            const key = known.get(header);
            if (!key) return;
            if (map[key] !== -1) throw new Error('Duplicate attendance column: ' + headers[index]);
            map[key] = index;
        });
        if (map.email < 0 || map.name < 0) throw new Error('Student Email and Student Name columns are required.');
        normalized.forEach((header, index) => {
            if (!header || known.has(header)) return;
            if (/^(?:day|s|session|meeting|week)\s*\d+$/i.test(header) || (index > map.name && index < map.attended)) {
                map.days.push(index);
            }
        });
        if (!map.days.length && map.attended < 0) throw new Error('Add daily attendance or a Sessions Attended column.');
        return map;
    }

    function attendanceNumber(cell, whole = false) {
        const raw = text(cell?.v);
        const pattern = whole ? /^\d{1,10}(?:\.0{1,2})?$/ : /^\d{1,7}(?:\.\d{1,2})?$/;
        if (cell?.f || /%/.test(text(cell?.w) + text(cell?.z)) || !pattern.test(raw)) return NaN;
        return Number(raw);
    }

    function parseAttendanceWorksheet(sheet, { roster, defaultTotalSessions }) {
        if (!sheet?.['!ref']) throw new Error('The attendance sheet is empty.');
        const { utils } = window.XLSX;
        const range = utils.decode_range(sheet['!ref']);
        if (range.e.r - range.s.r > 5000 || range.e.c - range.s.c > 256) {
            throw new Error('The attendance sheet is too large. Remove unused rows and columns.');
        }
        const cell = (r, c) => c < 0 ? undefined : sheet[utils.encode_cell({ r, c: c + range.s.c })];
        const headers = Array.from({ length: range.e.c - range.s.c + 1 }, (_, c) => {
            const header = cell(range.s.r, c);
            return header?.w ?? header?.v;
        });
        const map = resolveColumnMap(headers);
        const emails = new Set(roster.map(student => text(student.email).toLowerCase()));
        const rows = [];
        const counts = new Map();

        for (let r = range.s.r + 1; r <= range.e.r; r++) {
            const value = column => text(cell(r, column)?.v);
            const sheetEmail = value(map.email).toLowerCase();
            const unescaped = sheetEmail.replace(/^' (?=[=+\-@])/, '');
            const email = emails.has(unescaped) ? unescaped : sheetEmail;
            const name = value(map.name);
            const dailyCells = map.days.map(column => cell(r, column)).filter(mark => mark?.f || text(mark?.v));
            const manual = cell(r, map.attended);
            const manualTotal = cell(r, map.total);
            const manualEntered = !manual?.f && text(manual?.v);
            const row = { rowNumber: r + 1, email, name, rawScore: null, totalItems: null, status: 'Skipped', reason: 'No attendance entered.' };
            rows.push(row);
            if (!dailyCells.length && !manualEntered) continue;
            if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                Object.assign(row, { status: 'Invalid', reason: 'Enter a valid student email.' });
                continue;
            }
            counts.set(email, (counts.get(email) ?? 0) + 1);
            const marks = dailyCells.map(mark => mark.f ? '' : text(mark.v).toUpperCase());
            if (marks.some(mark => !Object.hasOwn(DAY_POINTS, mark))) {
                Object.assign(row, { status: 'Invalid', reason: 'Use P, L, E, or A for daily attendance.' });
                continue;
            }
            const score = marks.length ? marks.reduce((sum, mark) => sum + DAY_POINTS[mark], 0) : attendanceNumber(manual);
            const total = marks.length ? marks.length
                : manualTotal?.f || !text(manualTotal?.v) ? defaultTotalSessions : attendanceNumber(manualTotal, true);
            if (!Number.isFinite(score) || !Number.isInteger(total) || total < 1 || total > 2147483647 || score > total) {
                Object.assign(row, { status: 'Invalid', reason: 'Enter a score and a positive whole-number session total.' });
                continue;
            }
            const matched = emails.has(email);
            Object.assign(row, { rawScore: score.toFixed(2), totalItems: total,
                status: matched ? 'Ready' : 'Unmatched', reason: matched ? '' : 'Email is outside this class roster.' });
        }

        for (const row of rows) {
            if (row.status !== 'Skipped' && counts.get(row.email) > 1) {
                Object.assign(row, { status: 'Invalid', reason: 'Duplicate student email.' });
            }
        }
        return rows;
    }

    let spreadsheetRequest;

    function loadAttendanceSpreadsheet() {
        if (window.XLSX) return Promise.resolve(window.XLSX);
        if (!spreadsheetRequest) {
            const script = document.createElement('script');
            script.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
            spreadsheetRequest = new Promise((resolve, reject) => {
                const failed = () => {
                    script.remove();
                    reject(new Error('Spreadsheet tools could not load. Reopen Attendance Sheet to retry.'));
                };
                script.addEventListener('load', () => window.XLSX ? resolve(window.XLSX) : failed(), { once: true });
                script.addEventListener('error', failed, { once: true });
                document.head.appendChild(script);
            }).catch(error => {
                spreadsheetRequest = undefined;
                throw error;
            });
        }
        return spreadsheetRequest;
    }

    function initializeAttendanceImport() {
        const byId = id => document.getElementById(id);
        const dialog = byId('attendanceImportDialog');
        const courseSelect = byId('attendanceCourse');
        const period = byId('attendancePeriod');
        const componentSelect = byId('attendanceComponent');
        const sessions = byId('attendanceSessions');
        const file = byId('attendanceUpload');
        const preview = byId('attendancePreview');
        const previewRows = byId('attendancePreviewRows');
        const status = byId('attendanceStatus');
        const spreadsheetStatus = byId('attendanceSpreadsheetStatus');
        const confirm = byId('attendanceConfirm');
        const close = byId('attendanceClose');
        const downloadExcel = byId('attendanceDownloadExcel');
        const openButton = byId('openAttendanceImportBtn');

        const elements = [
            dialog, courseSelect, period, componentSelect, sessions, file, preview,
            previewRows, status, spreadsheetStatus, confirm, close, downloadExcel,
            openButton
        ];
        if (elements.some(element => !element)) return;

        let roster;
        let rows = [];
        let targetVersion = 0;
        let importing = false;
        let loadingRoster = true;

        const course = () => window.getStandingCourses().find(item => String(item.id) === courseSelect.value);
        const targetComponents = () => (course()?.components ?? []).filter(item => item.period === period.value && item.is_attendance === true);
        const component = () => targetComponents().find(item => String(item.database_id) === componentSelect.value);

        function setDownloadAvailability(loading = loadingRoster) {
            loadingRoster = loading;
            downloadExcel.disabled = loading || !window.XLSX;
            file.disabled = loading || importing || !window.XLSX;
        }

        function clearPreview() {
            rows = [];
            file.value = '';
            preview.hidden = true;
            previewRows.replaceChildren();
            confirm.disabled = true;
        }

        function renderPreview() {
            previewRows.replaceChildren();
            for (const row of rows) {
                const tr = document.createElement('tr');
                const values = [
                    row.rowNumber, row.email || '—',
                    row.rawScore === null ? '—' : row.rawScore + ' / ' + row.totalItems
                ];
                for (const value of values) {
                    const td = document.createElement('td');
                    td.className = 'p-2';
                    td.textContent = value;
                    tr.appendChild(td);
                }
                const statusCell = document.createElement('td');
                statusCell.className = 'p-2';
                const statusPill = document.createElement('span');
                statusPill.className = 'inline-block rounded-full px-2 py-0.5 font-semibold ' + STATUS_COLORS[row.status];
                statusPill.textContent = row.status;
                statusCell.append(statusPill, row.reason ? ' ' + row.reason : '');
                tr.appendChild(statusCell);
                previewRows.appendChild(tr);
            }
            preview.hidden = rows.length === 0;
            const ready = rows.filter(row => row.status === 'Ready').length;
            const invalid = rows.filter(row => row.status === 'Invalid').length;
            const unmatched = rows.filter(row => row.status === 'Unmatched').length;
            confirm.disabled = importing || !roster?.canImport || !ready || ready > MAX_IMPORT_ROWS || invalid > 0;
            status.textContent = ready > MAX_IMPORT_ROWS
                ? 'Import at most 500 ready rows at a time.'
                : ready + ' ready · ' + invalid + ' invalid · ' + unmatched + ' unmatched. '
                    + (invalid ? 'Fix all invalid rows before importing.' : 'Only ready rows are imported.');
            if (roster && !roster.canImport) status.textContent += ' Apply the attendance database migration before importing.';
        }

        async function loadRoster() {
            const request = ++targetVersion;
            roster = undefined;
            clearPreview();

            const activeCourse = course();
            const activeComponent = component();
            setDownloadAvailability(Boolean(activeCourse && activeComponent));
            if (!activeCourse || !activeComponent) {
                status.textContent = activeCourse
                    ? 'Mark a component as Attendance in Course Templates.'
                    : 'No active classes. You can download a sample sheet.';
                return;
            }

            status.textContent = 'Loading the student roster…';
            const params = new URLSearchParams({
                templateId: activeCourse.id, period: period.value, componentId: activeComponent.database_id
            });
            try {
                const response = await window.API.get('/professor/attendance/roster?' + params);
                if (request !== targetVersion) return;
                if (!Array.isArray(response.students)) throw new Error('The attendance roster response was incomplete.');
                roster = response;
                const count = response.students.length;
                status.textContent = count + (count === 1 ? ' student' : ' students') + ' in the current roster.';
                if (!response.canImport) status.textContent += ' Apply the attendance database migration before importing.';
            } catch (error) {
                if (request === targetVersion) status.textContent = error.message;
            } finally {
                if (request === targetVersion) setDownloadAvailability(false);
            }
        }

        function updateComponents() {
            const options = targetComponents().map(item => new Option(item.name, item.database_id));
            componentSelect.replaceChildren(...(options.length ? options : [new Option('No attendance components', '')]));
            componentSelect.disabled = !options.length;
            loadRoster();
        }

        openButton.addEventListener('click', async () => {
            dialog.showModal();
            const request = ++targetVersion;
            roster = undefined;
            clearPreview();
            courseSelect.disabled = true;
            period.disabled = true;
            componentSelect.disabled = true;
            setDownloadAvailability(true);
            status.textContent = 'Loading active classes…';
            spreadsheetStatus.hidden = Boolean(window.XLSX);
            spreadsheetStatus.textContent = window.XLSX ? '' : 'Loading spreadsheet tools…';
            loadAttendanceSpreadsheet().then(() => {
                if (!dialog.open) return;
                spreadsheetStatus.hidden = true;
                spreadsheetStatus.textContent = '';
                setDownloadAvailability();
            }).catch(error => {
                if (dialog.open) spreadsheetStatus.textContent = error.message;
            });
            try {
                await window.ensureProfessorStandings();
            } catch (error) {
                if (request === targetVersion && dialog.open) status.textContent = error.message;
                return;
            }
            if (request !== targetVersion || !dialog.open) return;
            const courses = window.getStandingCourses();
            const current = byId('courseFilter').value;
            const options = courses.map(item => new Option(item.code + ' — ' + item.title, item.id));
            courseSelect.replaceChildren(...(options.length ? options : [new Option('No active classes', '')]));
            courseSelect.disabled = !options.length;
            period.disabled = false;
            if (courses.some(item => String(item.id) === current)) courseSelect.value = current;
            updateComponents();
        });
        courseSelect.addEventListener('change', updateComponents);
        period.addEventListener('change', updateComponents);
        componentSelect.addEventListener('change', loadRoster);
        sessions.addEventListener('input', () => {
            if (rows.length || file.value) {
                clearPreview();
                status.textContent = 'Upload the sheet again to preview it with the new session total.';
            }
        });

        function download(format) {
            if (!sessions.reportValidity()) return;
            const students = roster?.students ?? [];
            const options = { students, totalSessions: Number(sessions.value), period: period.value, course: course(), component: component() };
            const prefix = students.length ? text(course()?.code).replace(/[^a-z0-9_-]/gi, '_') || 'course' : 'sample';
            const filename = prefix + '_' + period.value + '_attendance_template.' + format;
            try {
                if (format === 'xlsx') {
                    window.XLSX.writeFile(buildAttendanceWorkbook(options), filename);
                    return;
                }
                const csv = buildTemplateRows(options).map(row => row.map(value =>
                    '"' + String(value ?? '').replace(/"/g, '""') + '"'
                ).join(',')).join('\r\n');
                const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
                const anchor = document.createElement('a');
                anchor.href = url;
                anchor.download = filename;
                anchor.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch (error) {
                status.textContent = 'Could not download the template. ' + error.message;
            }
        }

        downloadExcel.addEventListener('click', () => download('xlsx'));

        file.addEventListener('change', async () => {
            const selected = file.files[0];
            const request = targetVersion;
            rows = [];
            renderPreview();
            if (!selected) return;
            try {
                if (!roster?.canImport) throw new Error('Choose an active attendance component before uploading.');
                if (!sessions.reportValidity()) return;
                if (!/\.(xlsx|xls|csv)$/i.test(selected.name) || selected.size > MAX_FILE_SIZE) {
                    throw new Error('Choose an .xlsx, .xls, or .csv file no larger than 2 MB.');
                }
                if (!window.XLSX) throw new Error('Spreadsheet tools are unavailable. Reopen Attendance Sheet to retry.');
                const bytes = await selected.arrayBuffer();
                if (request !== targetVersion || file.files[0] !== selected) return;
                const workbook = window.XLSX.read(bytes, { type: 'array', raw: true, cellNF: true, cellFormula: true });
                const sheet = workbook.Sheets.Attendance ?? workbook.Sheets[workbook.SheetNames[0]];
                rows = parseAttendanceWorksheet(sheet, { roster: roster.students, defaultTotalSessions: Number(sessions.value) });
                renderPreview();
            } catch (error) {
                if (request === targetVersion && file.files[0] === selected) status.textContent = error.message;
            }
        });

        confirm.addEventListener('click', async () => {
            if (confirm.disabled) return;
            const ready = rows.filter(row => row.status === 'Ready');
            const skipped = rows.filter(row => row.status === 'Unmatched').length;
            importing = true;
            confirm.disabled = true;
            close.disabled = true;
            const controls = [courseSelect, period, componentSelect, sessions, file];
            controls.forEach(control => { control.disabled = true; });
            status.textContent = 'Importing attendance…';
            try {
                const result = await window.API.post('/professor/attendance/import', {
                    templateId: Number(courseSelect.value), period: period.value, componentId: Number(componentSelect.value),
                    rows: ready.map(({ email, rawScore, totalItems }) => ({ email, rawScore, totalItems }))
                });
                clearPreview();
                const summary = 'Imported ' + result.importedCount + ' · Updated ' + result.updatedCount
                    + ' · Unmatched ' + (skipped + result.unmatchedEmails.length) + '.';
                status.textContent = summary;
                try {
                    await window.refreshProfessorDataAfterImport();
                } catch {
                    status.textContent = summary + ' Reload to see the updated class standing.';
                }
            } catch (error) {
                status.textContent = error.message;
            } finally {
                importing = false;
                close.disabled = false;
                controls.forEach(control => { control.disabled = false; });
                setDownloadAvailability();
                confirm.disabled = !rows.length;
            }
        });

        close.addEventListener('click', () => dialog.close());
        dialog.addEventListener('cancel', event => {
            if (importing) event.preventDefault();
        });
        dialog.addEventListener('close', () => {
            if (dialog.open) return;
            targetVersion++;
            clearPreview();
        });
    }

    window.initializeAttendanceImport = initializeAttendanceImport;
    window.AttendanceSheet = { buildTemplateRows, buildAttendanceWorkbook, resolveColumnMap, parseAttendanceWorksheet };
})();
