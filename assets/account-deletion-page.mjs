import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './supabase-public-config.mjs';
import {
  cooldownRemaining,
  deleteOwnAccount,
  requestDeletionLink
} from './account-deletion-core.mjs';

const lang = document.documentElement.lang === 'en' ? 'en' : 'tr';
const words = {
  tr: {
    linkSubmitted: 'İşlem başlatıldı. Bu adres kayıtlı ve girişe uygunsa hesaba erişim bağlantısı gönderilir. Gelen kutusu ile spam/gereksiz klasörünü kontrol edin. E-posta adresinin kayıtlı olup olmadığını bu sayfadan anlayamazsınız.',
    linkExpired: 'Bağlantı geçersiz veya süresi dolmuş olabilir. Yeni bağlantı isteyebilir ya da destek adresine yazabilirsiniz.',
    cooldown: 'Yeni bağlantı isteği için lütfen kısa süre bekleyin.',
    requestFailed: 'İstek şu anda tamamlanamadı. Biraz sonra yeniden deneyin veya destek adresine yazın.',
    initFailed: 'Güvenli hesap doğrulaması şu anda başlatılamıyor. Sayfayı yenileyin veya destek adresine yazın.',
    confirmReady: 'E-posta bağlantısı hesabınızı doğruladı. Silme işlemi henüz başlamadı. Devam etmek için uyarıyı okuyup açık onay verin.',
    confirmationRequired: 'Devam etmek için onay kutusunu işaretleyip HESABIMI SİL ifadesini aynen yazın.',
    authRequired: 'Doğrulama oturumu bulunamadı veya süresi doldu. Yeni bir bağlantı isteyin.',
    deletionFailed: 'Silme tamamlanamadı. Hesabınızın silindiği doğrulanmadı. Bağlantı oturumunuz geçerliyse yeniden deneyin; değilse yeni bağlantı isteyin.',
    deleted: 'Hesabınız ve hesapla ilişkili sunucu verileri silindi. Bu işlem geri alınamaz. Daha önce dışa aktardığınız veya başka cihazlarda çevrimdışı bulunan kopyaları ayrıca kaldırmanız gerekir.',
    cooldownCountdown: seconds => `Yeni bağlantı isteği için ${seconds} saniye bekleyin.`
  },
  en: {
    linkSubmitted: 'The request has been started. If this address is registered and eligible to sign in, an account-access link will be sent. Check your inbox and spam folder. This page does not reveal whether the address is registered.',
    linkExpired: 'The link may be invalid or expired. Request a new link or contact support.',
    cooldown: 'Please wait briefly before requesting another link.',
    requestFailed: 'The request could not be completed right now. Try again later or contact support.',
    initFailed: 'Secure account verification cannot start right now. Reload the page or contact support.',
    confirmReady: 'The email link verified access to the account. Deletion has not started. Read the warning and give explicit confirmation to continue.',
    confirmationRequired: 'To continue, tick the confirmation box and type HESABIMI SİL exactly.',
    authRequired: 'The verification session is missing or expired. Request a new link.',
    deletionFailed: 'Deletion could not be completed. The account is not confirmed deleted. Retry if the verification session is still valid; otherwise request a new link.',
    deleted: 'Your account and account-linked server data have been deleted. This cannot be undone. Remove exported files and offline copies on other devices separately.',
    cooldownCountdown: seconds => `Wait ${seconds} seconds before requesting another link.`
  }
}[lang];

const el = id => document.getElementById(id);
const requestForm = el('deletionRequestForm');
const requestButton = el('deletionRequestButton');
const requestStatus = el('deletionRequestStatus');
const requestUnavailable = el('deletionUnavailable');
const verifiedPanel = el('deletionVerifiedPanel');
const verifiedEmail = el('deletionVerifiedEmail');
const confirmForm = el('deletionConfirmForm');
const confirmedBox = el('deletionConfirmed');
const phraseInput = el('deletionPhrase');
const finalButton = el('deletionFinalButton');
const finalStatus = el('deletionFinalStatus');
const completePanel = el('deletionCompletePanel');
const requestStorage = window.sessionStorage;
const requestUrl = new URL(window.location.pathname, window.location.origin).href;
let deletionComplete = false;

function status(node, message, kind = 'info') {
  node.textContent = message;
  node.hidden = !message;
  node.dataset.kind = kind;
}

function updateFinalButton() {
  if (!finalButton) return;
  finalButton.disabled = !confirmedBox?.checked || phraseInput?.value !== 'HESABIMI SİL';
}

function applySession(session) {
  if (deletionComplete) return;
  const validSession = !!(session?.access_token && session?.user?.id);
  requestForm.hidden = validSession;
  verifiedPanel.hidden = !validSession;
  completePanel.hidden = true;
  if (validSession) {
    verifiedEmail.textContent = session.user.email || '';
    status(finalStatus, words.confirmReady, 'info');
    updateFinalButton();
  } else {
    verifiedEmail.textContent = '';
  }
}

function renderCooldown() {
  const left = cooldownRemaining(requestStorage);
  requestButton.disabled = left > 0;
  if (left > 0) status(requestStatus, words.cooldownCountdown(Math.ceil(left / 1000)), 'info');
  return left;
}

try {
  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      flowType: 'pkce',
      detectSessionInUrl: true,
      persistSession: true,
      autoRefreshToken: true,
      storageKey: 'mychapters-legal-delete-auth'
    }
  });

  requestUnavailable.hidden = true;
  requestButton.disabled = false;

  const urlParams = new URLSearchParams(window.location.search);
  const authError = urlParams.has('error') || urlParams.has('error_description') || urlParams.has('error_code');
  if (authError) {
    history.replaceState(null, document.title, requestUrl);
    status(requestStatus, words.linkExpired, 'error');
  }

  supabase.auth.onAuthStateChange((_event, session) => {
    queueMicrotask(() => applySession(session));
  });
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  applySession(data?.session || null);
  renderCooldown();
  window.setInterval(renderCooldown, 1000);

  const sendDeletionLink = async () => {
    if (renderCooldown() > 0) return;
    const email = el('deletionEmail').value;
    requestButton.disabled = true;
    status(requestStatus, '', 'info');
    const result = await requestDeletionLink({
      auth: supabase.auth,
      email,
      redirectTo: requestUrl,
      storage: requestStorage
    });
    if (result.status === 'invalid_email') {
      requestButton.disabled = false;
      status(requestStatus, lang === 'en' ? 'Enter a valid email address.' : 'Geçerli bir e-posta adresi girin.', 'error');
      return;
    }
    if (result.status === 'cooldown') {
      renderCooldown();
      return;
    }
    status(requestStatus, words.linkSubmitted, 'info');
    renderCooldown();
  };
  requestButton.addEventListener('click', sendDeletionLink);
  el('deletionEmail').addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); requestButton.click(); }
  });

  confirmedBox.addEventListener('change', updateFinalButton);
  phraseInput.addEventListener('input', updateFinalButton);

  const confirmDeletion = async () => {
    if (finalButton.disabled) {
      status(finalStatus, words.confirmationRequired, 'error');
      return;
    }
    finalButton.disabled = true;
    status(finalStatus, '', 'info');
    const result = await deleteOwnAccount(supabase, {
      confirmed: confirmedBox.checked,
      phrase: phraseInput.value
    });
    if (result.status === 'deleted') {
      deletionComplete = true;
      requestForm.hidden = true;
      verifiedPanel.hidden = true;
      completePanel.hidden = false;
      status(el('deletionCompleteStatus'), words.deleted, 'info');
      return;
    }
    if (result.status === 'authentication_required') {
      applySession(null);
      status(requestStatus, words.authRequired, 'error');
      return;
    }
    finalButton.disabled = false;
    status(finalStatus, result.status === 'confirmation_required' ? words.confirmationRequired : words.deletionFailed, 'error');
  };
  finalButton.addEventListener('click', confirmDeletion);
  phraseInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); finalButton.click(); }
  });

  el('deletionCancelButton').addEventListener('click', async () => {
    try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* Clear only this site's browser session. */ }
    confirmedBox.checked = false;
    phraseInput.value = '';
    updateFinalButton();
    status(finalStatus, '', 'info');
    applySession(null);
  });
} catch {
  requestUnavailable.hidden = false;
  requestButton.disabled = true;
  status(requestStatus, words.initFailed, 'error');
}
