(() => {
    const sidebar = document.getElementById('app-sidebar');
    if (!sidebar) return;

    const hoverMedia = window.matchMedia('(min-width: 48rem) and (hover: hover) and (pointer: fine)');

    function hasKeyboardFocus() {
        return sidebar.querySelector(':focus-visible') !== null;
    }

    function notifyAfterSlide() {
        const [slide] = sidebar.getAnimations();
        if (!slide) {
            sidebar.dispatchEvent(new Event('sidebar:toggle', { bubbles: true }));
            return;
        }

        slide.finished.then(() => {
            sidebar.dispatchEvent(new Event('sidebar:toggle', { bubbles: true }));
        }).catch(() => {
            // A new interaction superseded this transition.
        });
    }

    function setCollapsed(collapsed) {
        if (sidebar.hasAttribute('data-collapsed') === collapsed) return;

        sidebar.toggleAttribute('data-collapsed', collapsed);
        for (const item of sidebar.querySelectorAll('a, button')) {
            if (collapsed) item.title = item.textContent.trim();
            else item.removeAttribute('title');
        }
        notifyAfterSlide();
    }

    setCollapsed(hoverMedia.matches && !sidebar.matches(':hover'));

    sidebar.addEventListener('pointerenter', () => {
        if (hoverMedia.matches) setCollapsed(false);
    });

    sidebar.addEventListener('pointerleave', () => {
        if (hoverMedia.matches && !hasKeyboardFocus()) setCollapsed(true);
    });

    sidebar.addEventListener('focusin', () => setCollapsed(false));
    sidebar.addEventListener('focusout', () => {
        window.setTimeout(() => {
            if (hoverMedia.matches) {
                if (!sidebar.matches(':hover') && !hasKeyboardFocus()) setCollapsed(true);
            } else {
                setCollapsed(false);
            }
        });
    });

    hoverMedia.addEventListener('change', event => {
        setCollapsed(event.matches && !sidebar.matches(':hover') && !hasKeyboardFocus());
    });
})();
