/*
 * Support Desk embeddable widget.
 *
 *   <script src="https://YOUR-API/widget.js" data-key="pk_live_..."></script>
 *
 * Optional attributes:
 *   data-title="Contact support"   data-color="#5b5bd6"   data-position="right|left"
 *   data-target="my-div-id"        render the form inline inside that element instead of a floating button
 *   data-api="https://..."         override the API address (defaults to where this script was loaded from)
 *   data-meta='{"plan":"pro"}'     extra JSON attached to every ticket (shown to agents as context)
 */
(function () {
  var script = document.currentScript;
  if (!script) return;
  var key = script.getAttribute('data-key');
  if (!key) return console.error('[SupportDesk] data-key is missing');
  var api = (script.getAttribute('data-api') || new URL(script.src).origin).replace(/\/$/, '');
  var title = script.getAttribute('data-title') || 'Contact support';
  var color = script.getAttribute('data-color') || '#5b5bd6';
  var side = script.getAttribute('data-position') === 'left' ? 'left' : 'right';
  var targetId = script.getAttribute('data-target');
  var extra = {};
  try { extra = JSON.parse(script.getAttribute('data-meta') || '{}'); } catch (e) {}

  var css = '\
  :host{all:initial;font-family:system-ui,-apple-system,Segoe UI,sans-serif}\
  *{box-sizing:border-box}\
  .fab{position:fixed;bottom:20px;' + side + ':20px;background:' + color + ';color:#fff;border:0;border-radius:999px;padding:12px 20px;font:600 15px system-ui;cursor:pointer;box-shadow:0 6px 20px rgba(30,30,80,.25)}\
  .panel{background:#fff;color:#23263a;border-radius:16px;padding:20px;width:360px;max-width:calc(100vw - 32px);box-shadow:0 12px 40px rgba(30,30,80,.22);border:1px solid #e6e8f2}\
  .float{position:fixed;bottom:76px;' + side + ':20px;display:none}\
  .float.open{display:block}\
  h3{margin:0 0 4px;font-size:18px}\
  p.sub{margin:0 0 14px;color:#6b7090;font-size:13px}\
  label{display:block;font-size:13px;font-weight:600;margin:10px 0 4px}\
  input,textarea{width:100%;padding:9px 11px;border:1px solid #d9dcec;border-radius:10px;font:14px system-ui;color:#23263a;background:#fff}\
  input:focus,textarea:focus{outline:2px solid ' + color + '55;border-color:' + color + '}\
  textarea{min-height:96px;resize:vertical}\
  .hp{position:absolute;left:-9999px;opacity:0}\
  button.send{margin-top:14px;width:100%;background:' + color + ';color:#fff;border:0;border-radius:10px;padding:11px;font:600 15px system-ui;cursor:pointer}\
  button.send[disabled]{opacity:.6;cursor:default}\
  .err{color:#c2294b;font-size:13px;margin-top:10px}\
  .ok{text-align:center;padding:16px 0}.ok b{display:block;font-size:17px;margin-bottom:6px}';

  var host = document.createElement('div');
  var shadow = host.attachShadow({ mode: 'open' });
  var html = '<style>' + css + '</style>' +
    '<div class="panel ' + (targetId ? '' : 'float') + '" id="panel">' +
    '<form id="f" novalidate><h3></h3><p class="sub">We usually reply within a few hours.</p>' +
    '<label>Your name</label><input name="name" autocomplete="name" required>' +
    '<label>Email</label><input name="email" type="email" autocomplete="email" required>' +
    '<label>What do you need help with?</label><input name="subject" required>' +
    '<label>Details</label><textarea name="message" required></textarea>' +
    '<input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
    '<div class="err" id="err" role="alert"></div>' +
    '<button class="send" type="submit">Send message</button></form>' +
    '<div class="ok" id="ok" style="display:none"><b>Thanks, we got it.</b><span id="okmsg"></span></div></div>' +
    (targetId ? '' : '<button class="fab" id="fab">' + title.replace(/</g, '&lt;') + '</button>');
  shadow.innerHTML = html;
  shadow.querySelector('h3').textContent = title;

  var panel = shadow.getElementById('panel');
  var form = shadow.getElementById('f');
  var err = shadow.getElementById('err');
  var btn = form.querySelector('button.send');

  function mount() {
    var target = targetId && document.getElementById(targetId);
    (target || document.body).appendChild(host);
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);

  if (!targetId) {
    shadow.getElementById('fab').addEventListener('click', function () { panel.classList.toggle('open'); });
  }
  window.SupportDesk = { open: function () { panel.classList.add('open'); } };

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    err.textContent = '';
    var d = Object.fromEntries(new FormData(form).entries());
    if (!d.name || !d.email || !d.subject || !d.message) { err.textContent = 'Please fill in every field.'; return; }
    btn.disabled = true; btn.textContent = 'Sending...';
    var meta = Object.assign({ page: location.href }, extra);
    fetch(api + '/api/v1/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
      body: JSON.stringify({ name: d.name, email: d.email, subject: d.subject, message: d.message, website: d.website, metadata: meta })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || 'Something went wrong.');
        form.style.display = 'none';
        shadow.getElementById('ok').style.display = 'block';
        shadow.getElementById('okmsg').textContent = 'Your ticket number is #' + res.body.number + '. Check your email for updates.';
      })
      .catch(function (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Send message'; });
  });
})();
