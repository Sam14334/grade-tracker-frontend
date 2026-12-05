(function () {
    const root = document.documentElement;
    let verifiedUserId;
    let checkVersion = 0;
    let loggingOut = false;

    function cloak() {
        root.hidden = true;
        checkVersion++;
    }

    async function requireSession({ restored = false } = {}) {
        cloak();
        const version = checkVersion;
        let session;
        try {
            session = await API.session();
        } catch {
            if (version === checkVersion) window.location.replace('index.html');
            return null;
        }
        if (version !== checkVersion) return null;

        const user = session.user;
        const role = user?.roleId === 2 || user?.role?.toLowerCase() === 'professor' ? 'professor' : 'student';
        if (session.authenticated !== true || !user?.userId || role !== root.dataset.requiredRole) {
            window.location.replace('index.html');
            return null;
        }

        if (root.dataset.authRedirect) {
            window.location.replace(root.dataset.authRedirect);
            return null;
        }

        if (restored && user.userId !== verifiedUserId) {
            // Discard the cached document if it was never verified or belongs to another account.
            window.location.reload();
            return null;
        }

        verifiedUserId = user.userId;
        root.hidden = false;
        return session;
    }

    async function logout() {
        if (loggingOut) return;
        loggingOut = true;
        cloak();
        try {
            await API.post('/auth/logout', {});
        } catch {
            // The sign-in page will check whether a server session remains.
        }
        window.location.replace('index.html');
    }

    // Hide before the browser snapshots this document, then recheck it before revealing it.
    window.addEventListener('pagehide', cloak);
    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        if (loggingOut) window.location.replace('index.html');
        else requireSession({ restored: true });
    });

    window.ProtectedPage = { requireSession, logout };
    if (root.dataset.authRedirect) requireSession();
})();
