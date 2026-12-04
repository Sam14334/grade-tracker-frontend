(() => {
    const toggle = document.querySelector('.sidebar-toggle');
    const sidebar = toggle && document.getElementById(toggle.getAttribute('aria-controls'));
    if (!sidebar) return;

    const storageKey = 'gradeseer.sidebarCollapsed';

    function setCollapsed(collapsed) {
        sidebar.toggleAttribute('data-collapsed', collapsed);
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
        for (const item of sidebar.querySelectorAll('a, button')) {
            if (collapsed) item.title = item.textContent.trim();
            else item.removeAttribute('title');
        }
    }

    async function notifyAfterSlide() {
        const [slide] = sidebar.getAnimations();
        try {
            if (slide) await slide.finished;
        } catch {
            // A new toggle superseded this transition.
            return;
        }
        toggle.dispatchEvent(new Event('sidebar:toggle', { bubbles: true }));
    }

    function restoreCollapsed() {
        try {
            const saved = sessionStorage.getItem(storageKey);
            if (saved !== null) setCollapsed(saved === 'true');
        } catch {
            // The sidebar still works when browser storage is unavailable.
        }
    }

    restoreCollapsed();
    window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
            restoreCollapsed();
            notifyAfterSlide();
        }
    });

    toggle.addEventListener('click', () => {
        const collapsed = !sidebar.hasAttribute('data-collapsed');
        setCollapsed(collapsed);
        try {
            sessionStorage.setItem(storageKey, String(collapsed));
        } catch {
            // The current page can still use the chosen state.
        }
        notifyAfterSlide();
    });

    toggle.hidden = false;
})();
