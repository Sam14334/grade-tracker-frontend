// Tab Switcher (Login / Register)
function switchTab(tab) {
    const loginSection = document.getElementById('loginSection');
    const registerForm = document.getElementById('registerForm');
    const forgotSection = document.getElementById('forgotPasswordSection');
    const mainNavTabs = document.getElementById('mainNavTabs');

    hideAlert();
    clearResetResendTimer();
    mainNavTabs.classList.remove('hidden');
    if (forgotSection) forgotSection.classList.add('hidden');

    if (tab === 'login') {
        loginSection.classList.remove('hidden');
        registerForm.classList.add('hidden');
        document.getElementById('loginTabBtn').className = "flex-1 py-2.5 text-xs sm:text-sm font-bold rounded-2xl transition-all text-maroon-800 bg-white shadow-sm flex items-center justify-center gap-2 cursor-pointer";
        document.getElementById('registerTabBtn').className = "flex-1 py-2.5 text-xs sm:text-sm font-semibold rounded-2xl transition-all text-slate-500 hover:text-slate-800 flex items-center justify-center gap-2 cursor-pointer";
    } else {
        registerForm.classList.remove('hidden');
        loginSection.classList.add('hidden');
        document.getElementById('registerTabBtn').className = "flex-1 py-2.5 text-xs sm:text-sm font-bold rounded-2xl transition-all text-maroon-800 bg-white shadow-sm flex items-center justify-center gap-2 cursor-pointer";
        document.getElementById('loginTabBtn').className = "flex-1 py-2.5 text-xs sm:text-sm font-semibold rounded-2xl transition-all text-slate-500 hover:text-slate-800 flex items-center justify-center gap-2 cursor-pointer";
    }
}

let resetResendTimer = null;

function clearResetResendTimer() {
    if (resetResendTimer) {
        clearInterval(resetResendTimer);
        resetResendTimer = null;
    }
    const resendBtn = document.getElementById('resendResetBtn');
    if (resendBtn) {
        resendBtn.disabled = false;
        resendBtn.textContent = 'Resend Code';
    }
}

function startResetResendCooldown(seconds) {
    const resendBtn = document.getElementById('resendResetBtn');
    if (!resendBtn) return;

    clearResetResendTimer();

    let remaining = Math.max(1, parseInt(seconds, 10));
    resendBtn.disabled = true;
    resendBtn.textContent = `Resend in ${remaining}s`;

    resetResendTimer = setInterval(() => {
        remaining--;
        if (remaining <= 0) {
            clearResetResendTimer();
        } else {
            resendBtn.textContent = `Resend in ${remaining}s`;
        }
    }, 1000);
}

function openForgotPassword() {
    hideAlert();
    clearResetResendTimer();
    document.getElementById('mainNavTabs').classList.add('hidden');
    document.getElementById('loginSection').classList.add('hidden');
    document.getElementById('registerForm').classList.add('hidden');
    document.getElementById('forgotPasswordSection').classList.remove('hidden');
    document.getElementById('forgotRequestForm').classList.remove('hidden');
    document.getElementById('forgotResetForm').classList.add('hidden');
    document.getElementById('forgotSubtitle').textContent =
        "Enter your registered PUP email and we'll send a 6-digit confirmation code.";

    const loginEmail = document.getElementById('loginEmail').value.trim();
    const forgotEmail = document.getElementById('forgotEmail');
    if (loginEmail && !forgotEmail.value) {
        forgotEmail.value = loginEmail;
    }
    forgotEmail.focus();
}

function showForgotResetStep(email, cooldownSeconds = 60) {
    document.getElementById('forgotRequestForm').classList.add('hidden');
    document.getElementById('forgotResetForm').classList.remove('hidden');
    document.getElementById('forgotSubtitle').textContent =
        'Enter the 6-digit code sent to your email and choose a new password.';
    document.getElementById('resetEmailDisplay').textContent = email;
    document.getElementById('resetOtpCode').value = '';
    document.getElementById('resetNewPassword').value = '';
    document.getElementById('resetConfirmPassword').value = '';
    document.getElementById('resetOtpCode').focus();
    startResetResendCooldown(cooldownSeconds);
}

function isOfficialPupEmailAddress(email) {
    const parts = email.split('@');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
    return parts[1] === 'iskolarngbayan.pup.edu.ph' || parts[1] === 'pup.edu.ph';
}

async function submitForgotRequest(event) {
    event.preventDefault();
    const email = document.getElementById('forgotEmail').value.trim().toLowerCase();
    if (!isOfficialPupEmailAddress(email)) {
        showAlert('Please enter an official @iskolarngbayan.pup.edu.ph or @pup.edu.ph email address.', 'error');
        return;
    }

    const button = document.getElementById('forgotRequestSubmitBtn');
    const originalHtml = button.innerHTML;
    button.disabled = true;
    button.textContent = 'Sending code...';

    try {
        const data = await API.post('/auth/forgot-password', { email });
        showForgotResetStep(data.email || email, data.cooldown || 60);
        showAlert(data.message || 'A 6-digit confirmation code has been sent to your email.', 'success');
    } catch (error) {
        showAlert(error.message || 'Could not send reset code.', 'error');
    } finally {
        button.disabled = false;
        button.innerHTML = originalHtml;
    }
}

async function submitResetPassword(event) {
    event.preventDefault();
    const otp = document.getElementById('resetOtpCode').value.trim();
    const password = document.getElementById('resetNewPassword').value;
    const confirmPassword = document.getElementById('resetConfirmPassword').value;

    if (!/^\d{6}$/.test(otp)) {
        showAlert('Please enter all 6 digits of the confirmation code.', 'error');
        return;
    }
    if (password.length < 6) {
        showAlert('Password must be at least 6 characters long.', 'error');
        return;
    }
    if (password !== confirmPassword) {
        showAlert('Passwords do not match. Please try again.', 'error');
        return;
    }

    const button = document.getElementById('forgotResetSubmitBtn');
    const originalHtml = button.innerHTML;
    button.disabled = true;
    button.textContent = 'Resetting password...';

    try {
        const data = await API.post('/auth/reset-password', { otp, password, confirmPassword });
        const resetEmail = data.email || document.getElementById('resetEmailDisplay').textContent.trim();
        switchTab('login');
        if (resetEmail) {
            document.getElementById('loginEmail').value = resetEmail;
            selectRole(resetEmail.endsWith('@pup.edu.ph') ? 'professor' : 'student');
        }
        document.getElementById('loginPassword').value = '';
        showAlert(data.message || 'Password reset successfully! You can now log in.', 'success');
    } catch (error) {
        if (error.data && error.data.locked) {
            openForgotPassword();
        }
        showAlert(error.message || 'Could not reset password.', 'error');
    } finally {
        button.disabled = false;
        button.innerHTML = originalHtml;
    }
}

async function resendResetCode() {
    try {
        const data = await API.post('/auth/resend-reset-otp', {});
        showAlert(data.message || 'A new confirmation code has been sent to your email.', 'success');
        startResetResendCooldown(data.cooldown || 60);
    } catch (error) {
        showAlert(error.message || 'Failed to resend code.', 'error');
        if (error.data && error.data.retry_after) {
            startResetResendCooldown(error.data.retry_after);
        }
    }
}

// Student/Professor Role Switcher (Login)
function selectRole(role) {
    const studentBtn = document.getElementById('studentRoleBtn');
    const professorBtn = document.getElementById('professorRoleBtn');
    const roleInput = document.getElementById('userRoleInput');
    const emailLabel = document.getElementById('loginEmailLabel');
    const emailIcon = document.getElementById('loginEmailIcon');
    const emailInput = document.getElementById('loginEmail');

    roleInput.value = role;

    if (role === 'student') {
        studentBtn.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all text-maroon-900 bg-white shadow-sm flex items-center justify-center gap-1.5 cursor-pointer";
        professorBtn.className = "flex-1 py-2 text-xs font-semibold rounded-lg transition-all text-slate-500 hover:text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer";
        emailLabel.textContent = "Student Email (@iskolarngbayan.pup.edu.ph)";
        emailIcon.className = "fa-solid fa-user-graduate absolute left-4 top-3.5 text-slate-400 text-sm";
        emailInput.placeholder = "e.g. name@iskolarngbayan.pup.edu.ph";
    } else {
        professorBtn.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all text-maroon-900 bg-white shadow-sm flex items-center justify-center gap-1.5 cursor-pointer";
        studentBtn.className = "flex-1 py-2 text-xs font-semibold rounded-lg transition-all text-slate-500 hover:text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer";
        emailLabel.textContent = "Faculty Email (@pup.edu.ph)";
        emailIcon.className = "fa-solid fa-chalkboard-user absolute left-4 top-3.5 text-slate-400 text-sm";
        emailInput.placeholder = "e.g. name@pup.edu.ph";
    }
    if (!document.querySelector('#loginForm button[type="submit"]').disabled) {
        document.getElementById('signInBtnText').textContent = signInLabel();
    }
}

// Registration Role Change Helper
function handleRegRoleChange(role) {
    const emailInput = document.getElementById('regEmail');
    const domainSpan = document.getElementById('regEmailDomainRequired');
    if (role === 'professor') {
        emailInput.placeholder = "e.g. name@pup.edu.ph";
        domainSpan.textContent = "@pup.edu.ph";
    } else {
        emailInput.placeholder = "e.g. name@iskolarngbayan.pup.edu.ph";
        domainSpan.textContent = "@iskolarngbayan.pup.edu.ph";
    }
}

// Login Form Validation
function handleLoginValidation(e) {
    const email = document.getElementById('loginEmail').value.trim().toLowerCase();
    const role = document.getElementById('userRoleInput').value;

    const parts = email.split('@');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
        e.preventDefault();
        showAlert('Please enter a valid email address.', 'error');
        return false;
    }

    const domain = parts[1];
    if (role === 'student' && domain !== 'iskolarngbayan.pup.edu.ph') {
        e.preventDefault();
        showAlert('Student sign-in requires an official @iskolarngbayan.pup.edu.ph email address. Other domains (e.g. Gmail) are not accepted.', 'error');
        return false;
    }

    if (role === 'professor' && domain !== 'pup.edu.ph') {
        e.preventDefault();
        showAlert('Professor sign-in requires an official @pup.edu.ph email address. Other domains (e.g. Gmail) are not accepted.', 'error');
        return false;
    }

    hideAlert();
    return true;
}

// Registration Form Validation
function handleRegister(e) {
    const email = document.getElementById('regEmail').value.trim().toLowerCase();
    const role = document.getElementById('regRole').value;
    const pwd = document.getElementById('regPassword').value;
    const confirmPwd = document.getElementById('regConfirmPassword').value;

    const parts = email.split('@');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
        e.preventDefault();
        showAlert('Please enter a valid email address.', 'error');
        return false;
    }

    const domain = parts[1];
    if (role === 'student' && domain !== 'iskolarngbayan.pup.edu.ph') {
        e.preventDefault();
        showAlert('Student accounts must use an official @iskolarngbayan.pup.edu.ph email address. (Gmail and other providers are not accepted)', 'error');
        return false;
    }

    if (role === 'professor' && domain !== 'pup.edu.ph') {
        e.preventDefault();
        showAlert('Professor accounts must use an official @pup.edu.ph email address. (Gmail and other providers are not accepted)', 'error');
        return false;
    }

    if (pwd !== confirmPwd) {
        e.preventDefault();
        showAlert('Passwords do not match. Please try again.', 'error');
        return false;
    }

    if (pwd.length < 6) {
        e.preventDefault();
        showAlert('Password must be at least 6 characters long.', 'error');
        return false;
    }

    hideAlert();
    return true;
}

// Toggle Password Show/Hide
function togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    const icon = btn.querySelector('i');

    if (input.type === 'password') {
        input.type = 'text';
        icon.className = 'fa-solid fa-eye-slash text-sm';
    } else {
        input.type = 'password';
        icon.className = 'fa-solid fa-eye text-sm';
    }
}

// Alert Helper Functions
function showAlert(msg, type = 'error') {
    const alertBox = document.getElementById('authAlert');
    const alertIcon = document.getElementById('alertIcon');
    const alertMessage = document.getElementById('alertMessage');

    alertMessage.textContent = msg;
    alertBox.classList.remove('hidden', 'bg-rose-50', 'text-rose-800', 'bg-emerald-50', 'text-emerald-800', 'border-rose-200', 'border-emerald-200');

    if (type === 'error') {
        alertBox.classList.add('bg-rose-50', 'text-rose-800', 'border', 'border-rose-200');
        alertIcon.className = 'fa-solid fa-circle-exclamation mt-0.5 text-sm text-rose-600';
    } else {
        alertBox.classList.add('bg-emerald-50', 'text-emerald-800', 'border', 'border-emerald-200');
        alertIcon.className = 'fa-solid fa-circle-check mt-0.5 text-sm text-emerald-600';
    }
}

function hideAlert() {
    document.getElementById('authAlert').classList.add('hidden');
}

function getCookie(name) {
    const prefix = name + '=';
    const cookie = document.cookie.split('; ').find(row => row.startsWith(prefix));
    return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : '';
}

function signInLabel() {
    const role = document.getElementById('userRoleInput').value;
    return role === 'professor' ? 'Sign In as Professor' : 'Sign In as Student';
}

function resetSignInButton() {
    document.querySelector('#loginForm button[type="submit"]').disabled = false;
    document.getElementById('signInBtnText').textContent = signInLabel();
}

async function submitLogin(event) {
    if (event.defaultPrevented) return;
    event.preventDefault();

    const button = event.currentTarget.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    document.getElementById('signInBtnText').textContent = 'Signing in...';

    let data;
    try {
        data = await API.post('/auth/login', {
            email: document.getElementById('loginEmail').value,
            password: document.getElementById('loginPassword').value,
            role: document.getElementById('userRoleInput').value,
            rememberMe: document.getElementById('rememberMe').checked
        });
    } catch (error) {
        showAlert(error.message, 'error');
        return;
    } finally {
        resetSignInButton();
    }
    window.location.href = data.redirect || 'student_dashboard.html';
}

async function submitRegister(event) {
    if (event.defaultPrevented) return;
    event.preventDefault();

    const button = event.currentTarget.querySelector('button[type="submit"]');
    const originalText = button.innerHTML;
    button.disabled = true;
    button.textContent = 'Creating account...';

    try {
        const data = await API.post('/auth/register', {
            fullName: document.getElementById('regFullName').value,
            role: document.getElementById('regRole').value,
            email: document.getElementById('regEmail').value,
            password: document.getElementById('regPassword').value,
            confirmPassword: document.getElementById('regConfirmPassword').value
        });
        window.location.href = data.redirect || 'otp.html';
    } catch (error) {
        showAlert(error.message, 'error');
        button.disabled = false;
        button.innerHTML = originalText;
    }
}

async function redirectSignedInUser() {
    try {
        const session = await API.session();
        if (session.authenticated) {
            const professor = session.user.roleId === 2 || session.user.role.toLowerCase() === 'professor';
            window.location.replace(professor ? 'professor_dashboard.html' : 'student_dashboard.html');
        }
    } catch (error) {
        showAlert(error.message, 'error');
    }
}

document.addEventListener("DOMContentLoaded", () => {
    const loginForm = document.getElementById('loginForm');
    const registerForm = document.getElementById('registerForm');
    const forgotRequestForm = document.getElementById('forgotRequestForm');
    const forgotResetForm = document.getElementById('forgotResetForm');
    loginForm.addEventListener('submit', submitLogin);
    registerForm.addEventListener('submit', submitRegister);
    if (forgotRequestForm) forgotRequestForm.addEventListener('submit', submitForgotRequest);
    if (forgotResetForm) forgotResetForm.addEventListener('submit', submitResetPassword);

    const rememberedEmail = getCookie('remembered_email');
    if (rememberedEmail) {
        document.getElementById('loginEmail').value = rememberedEmail;
        document.getElementById('rememberMe').checked = true;
    }
    if (document.getElementById('loginEmail').value.endsWith('@pup.edu.ph')) {
        selectRole('professor');
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('registered') === 'success') {
        showAlert('Account registered successfully! You can now log in.', 'success');
        window.history.replaceState({}, document.title, window.location.pathname);
    } else if (params.get('error')) {
        showAlert(decodeURIComponent(params.get('error')), 'error');
        window.history.replaceState({}, document.title, window.location.pathname);
    }

    redirectSignedInUser();
});

window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    resetSignInButton();
    redirectSignedInUser();
});
