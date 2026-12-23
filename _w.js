(function () {
  'use strict';

  // Relay nodes (https://host/gun) — see only encrypted blobs, no identity.
  // Empty since Dec 2026: the two public relays used until then went offline for good. See README → Relay.
  var _P = [];
  // Presence is republished this often, and ignored when older than the second value (allows for clock differences)
  var _BEAT = 20000, _FRESH = 120000;
  // 6-hour time window for channel rotation (counter code)
  var _W = 21600000;
  var _V = 'sd.v1.';
  // localStorage key (obfuscated)
  var _K = '\x5f\x73\x64';

  var _G = null;        // Gun instance (lazy)
  var _seen = new Map(); // dedup received messages

  // ── Encoding helpers ────────────────────────────────────────────────────────
  function _b4e(ab) {
    var u = new Uint8Array(ab), s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  }
  function _b4d(s) {
    var bin = atob(s), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u.buffer;
  }
  var _te = new TextEncoder();
  var _td = new TextDecoder();
  function _rnd(n) { var b = new Uint8Array(n); crypto.getRandomValues(b); return b; }
  function _hx(buf) {
    return Array.from(new Uint8Array(buf))
      .map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  // ── Crypto ───────────────────────────────────────────────────────────────────
  async function _hmac(key, msg) {
    var k = await crypto.subtle.importKey(
      'raw', _te.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return _hx(await crypto.subtle.sign('HMAC', k, _te.encode(msg)));
  }

  // AES-GCM key derived from secret via PBKDF2 (for key-exchange encryption)
  async function _kdf(secret, info) {
    var raw = await crypto.subtle.importKey('raw', _te.encode(secret), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: _te.encode(info), iterations: 100000, hash: 'SHA-256' },
      raw,
      { name: 'AES-GCM', length: 256 },
      false, ['encrypt', 'decrypt']
    );
  }

  // Encrypt: returns "ivB64.ctB64"
  async function _enc(key, data) {
    var iv = _rnd(12);
    var ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv }, key,
      typeof data === 'string' ? _te.encode(data) : data
    );
    return _b4e(iv) + '.' + _b4e(ct);
  }

  // Decrypt: takes "ivB64.ctB64"
  async function _dec(key, blob) {
    var p = blob.split('.');
    return crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: _b4d(p[0]) }, key, _b4d(p[1])
    );
  }

  // ECDH keypair (P-384, ephemeral — never stored)
  async function _genKp() {
    return crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-384' }, true, ['deriveKey']);
  }

  // Export public key as JSON string
  async function _expPub(kp) {
    return JSON.stringify(await crypto.subtle.exportKey('jwk', kp.publicKey));
  }

  // Import a public key from JSON string
  async function _impPub(s) {
    return crypto.subtle.importKey(
      'jwk', JSON.parse(s), { name: 'ECDH', namedCurve: 'P-384' }, false, []
    );
  }

  // Derive AES-GCM session key from ECDH (PFS: myPriv is ephemeral)
  async function _dhKey(priv, theirPub) {
    return crypto.subtle.deriveKey(
      { name: 'ECDH', public: theirPub }, priv,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  // ── Secret / channel ─────────────────────────────────────────────────────────
  // Load or generate room secret (stored in localStorage)
  function _getSec() {
    var s = localStorage.getItem(_K);
    if (!s) {
      var b = _rnd(16);
      s = btoa(String.fromCharCode.apply(null, b))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
      localStorage.setItem(_K, s);
    }
    return s;
  }

  // Channel ID rotates every 6 hours — the "counter code"
  async function _chanId(secret) {
    var period = Math.floor(Date.now() / _W);
    return (await _hmac(secret, _V + period)).slice(0, 32);
  }

  // ── Lazy loaders ─────────────────────────────────────────────────────────────
  // Pinned with integrity: these run next to the chat's keys.
  function _injectScript(src, sri) {
    return new Promise(function (res, rej) {
      if (document.querySelector('script[src="' + src + '"]')) { res(); return; }
      var el = document.createElement('script');
      el.src = src; el.integrity = sri; el.crossOrigin = 'anonymous';
      el.onload = res;
      el.onerror = function (e) { el.remove(); rej(e); }; // or the next try would find the tag and think it loaded
      document.head.appendChild(el);
    });
  }
  async function _loadRelay() {
    await _injectScript('https://cdn.jsdelivr.net/npm/gun@0.2020.1241/gun.js',
      'sha384-kbwmlcfKNZA6XzoIlQUaH+9lLpNh5TWrzzDmSlCpY48SEs49CCDQs50Q6x2xAl4v');
  }
  async function _loadAll() {
    await _loadRelay();
    await _injectScript('https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js',
      'sha384-3zSEDfvllQohrq0PHL1fOXJuC/jSOO34H46t6UQfobFOmxE5BpjjaIJY5F2/bMnU');
  }

  function _gun() {
    if (!_G) _G = Gun({ peers: _P });
    return _G;
  }

  // ── Styles ───────────────────────────────────────────────────────────────────
  function _injectStyles() {
    if (document.getElementById('_wcs')) return;
    var s = document.createElement('style');
    s.id = '_wcs';
    s.textContent =
      // Chat overlay
      '#_wo{position:fixed;inset:0;z-index:9999;background:var(--anthropic-dark,#141413);' +
        'display:flex;flex-direction:column;font-family:Poppins,sans-serif;color:#faf9f5}' +
      '#_wh{display:flex;align-items:center;padding:16px;border-bottom:1px solid #232321;gap:10px}' +
      '#_wh span{flex:1;font-size:14px;font-weight:600;letter-spacing:.03em}' +
      '#_wcl{background:none;border:none;color:#a3a39d;cursor:pointer;font-size:24px;' +
        'line-height:1;padding:2px 8px;min-width:44px;min-height:44px;' +
        'display:flex;align-items:center;justify-content:center}' +
      '#_wml{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:8px}' +
      '#_wst{text-align:center;color:#a3a39d;font-size:12px;padding:12px;' +
        'letter-spacing:.02em}' +
      '.wm{max-width:76%;padding:10px 14px;border-radius:18px;font-size:14px;' +
        'line-height:1.5;word-break:break-word}' +
      '.wm.me{align-self:flex-end;background:#d97757;color:#fff;' +
        'border-bottom-right-radius:4px}' +
      '.wm.th{align-self:flex-start;background:#242422;color:#faf9f5;' +
        'border-bottom-left-radius:4px}' +
      '#_wif{display:flex;padding:10px 12px;gap:8px;border-top:1px solid #232321;' +
        'padding-bottom:calc(10px + env(safe-area-inset-bottom))}' +
      '#_wit{flex:1;background:#1c1c1a;border:1px solid #333;border-radius:12px;' +
        'color:#faf9f5;padding:10px 13px;font-size:15px;font-family:inherit;' +
        'resize:none;outline:none;max-height:120px;overflow-y:auto}' +
      '#_wsb{background:#d97757;border:none;border-radius:12px;color:#fff;' +
        'padding:0 18px;font-weight:600;cursor:pointer;font-family:inherit;' +
        'font-size:15px;min-width:48px;min-height:48px}' +
      '#_wsb:disabled{opacity:.35;cursor:default}' +
      // Admin panel
      '#_adm{position:fixed;inset:0;z-index:10000;' +
        'background:rgba(14,14,13,.93);display:flex;align-items:center;justify-content:center}' +
      '#_admi{background:#faf9f5;border-radius:20px;padding:28px 24px;' +
        'max-width:310px;width:92%;display:flex;flex-direction:column;' +
        'gap:14px;align-items:center;position:relative}' +
      '#_admi h3{margin:0;font-size:15px;font-weight:600;color:#141413;letter-spacing:.01em}' +
      '#_admi small{font-size:12px;color:#63635f;text-align:center;' +
        'line-height:1.6;display:block}' +
      '#_aqr{width:200px;height:200px;flex-shrink:0}' +
      '#_admi button{width:100%;padding:11px;border:none;border-radius:10px;' +
        'font-weight:600;font-family:inherit;font-size:14px;cursor:pointer}' +
      '#_ab1{background:#d97757;color:#fff}' +
      '#_ab2{background:#e8e6dc;color:#141413}' +
      '#_ab3{background:#f0ede6;color:#5c5c59;font-weight:500}' +
      '#_axb{position:absolute!important;top:14px;right:14px;background:none!important;' +
        'border:none!important;cursor:pointer;font-size:20px;color:#63635f;' +
        'padding:0!important;width:auto!important;min-width:0!important}';
    document.head.appendChild(s);
  }

  // ── Admin panel ──────────────────────────────────────────────────────────────
  async function _showAdmin() {
    await _loadAll();
    _injectStyles();

    var sec = _getSec();
    // After the #: browsers never send that part to a server, so the secret stays out of access logs.
    var url = location.origin + location.pathname + '#k=' + encodeURIComponent(sec);

    var old = document.getElementById('_adm');
    if (old) old.remove();

    var d = document.createElement('div');
    d.id = '_adm';
    d.innerHTML =
      '<div id="_admi">' +
        '<button id="_axb" title="Close" aria-label="Close">×</button>' +
        '<h3>🔒 Spectral Drift</h3>' +
        '<small>Share this QR to open a private channel.<br>' +
        (_P.length ? 'The room rotates every 6 hours automatically.'
          : 'No relay is set up right now, so two devices can’t reach each other.') + '</small>' +
        '<div id="_aqr"></div>' +
        '<button id="_ab1">Copy Link</button>' +
        '<button id="_ab2">Open Chat</button>' +
        '<button id="_ab3">New Room</button>' +
      '</div>';
    document.body.appendChild(d);

    // Generate QR
    new QRCode(document.getElementById('_aqr'), {
      text: url, width: 200, height: 200,
      colorDark: '#141413', colorLight: '#ffffff',
      correctLevel: QRCode.CorrectLevel.M
    });

    document.getElementById('_axb').onclick = function () { d.remove(); };

    document.getElementById('_ab1').onclick = function () {
      var btn = document.getElementById('_ab1');
      function done() {
        btn.textContent = 'Copied ✓';
        setTimeout(function () { btn.textContent = 'Copy Link'; }, 2000);
      }
      if (navigator.clipboard) { navigator.clipboard.writeText(url).then(done); }
      else { prompt('Copy this link:', url); done(); }
    };

    document.getElementById('_ab2').onclick = function () {
      d.remove();
      _startChat(sec);
    };

    // Rotate secret → old QR permanently dead
    document.getElementById('_ab3').onclick = function () {
      localStorage.removeItem(_K);
      d.remove();
      _showAdmin();
    };
  }

  // ── Chat panel ───────────────────────────────────────────────────────────────
  function _startChat(sec) {
    _injectStyles();
    var old = document.getElementById('_wo');
    if (old) old.remove();
    _seen.clear();

    var ov = document.createElement('div');
    ov.id = '_wo';
    ov.innerHTML =
      '<div id="_wh"><span>🔒 Spectral Drift</span>' +
        '<button id="_wcl" title="Close" aria-label="Close">×</button></div>' +
      '<div id="_wml" aria-live="polite"><div id="_wst">Connecting…</div></div>' +
      '<div id="_wif">' +
        '<textarea id="_wit" rows="1" placeholder="Message…" aria-label="Message" disabled></textarea>' +
        '<button id="_wsb" aria-label="Send" disabled>↑</button>' +
      '</div>';
    document.body.appendChild(ov);

    var ml  = document.getElementById('_wml');
    var st  = document.getElementById('_wst');
    var inp = document.getElementById('_wit');
    var snd = document.getElementById('_wsb');

    document.getElementById('_wcl').onclick = function () { _leave(); clearInterval(beat); window.removeEventListener('pagehide', _leave); ov.remove(); };

    inp.addEventListener('input', function () {
      inp.style.height = 'auto';
      inp.style.height = Math.min(inp.scrollHeight, 120) + 'px';
    });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); _send(); }
    });
    snd.onclick = _send;

    var G       = _gun();
    var myId    = _hx(_rnd(4));  // random 8-hex session tag
    var myKp    = null;          // ephemeral ECDH keypair
    var encPub  = null;          // my public key, encrypted with the room secret
    var kex     = null;          // AES-GCM exchange key (derived from secret)
    var cid     = null, room = null; // the room I'm in; changes every 6 h until someone connects
    var keys    = {};            // peer id -> AES-GCM key derived with that peer's public key
    var hellos  = {};            // peer id -> proof, encrypted with that key, that the peer derived it too
    var peer    = null;          // who I'm talking to
    var beat    = null;

    function _addBubble(text, mine) {
      var el = document.createElement('div');
      el.className = 'wm ' + (mine ? 'me' : 'th');
      el.textContent = text;
      ml.appendChild(el);
      ml.scrollTop = ml.scrollHeight;
    }

    // A peer counts only after it proves, with a hello addressed to me, that it is there and holds the same key.
    // Presence alone isn't enough: a leftover from an earlier visit would take the place of the real peer.
    async function _tryPeer(id) {
      if (peer || !keys[id] || !hellos[id]) return;
      try { if (_td.decode(await _dec(keys[id], hellos[id])) !== id + '>' + myId) return; } catch (_) { return; }
      if (peer) return;
      peer = id;
      st.textContent = 'Secured ✓';
      inp.disabled = false;
      snd.disabled = false;
      inp.focus();
      var here = room;
      here.get('m').map().on(async function (msg, mkey) {
        if (here !== room || !msg || !msg.i || !msg.c || _seen.has(mkey)) return;
        _seen.set(mkey, 1);
        // Discard messages older than 12 hours
        if ((Date.now() - (msg.t || 0)) > 43200000) return;
        try {
          _addBubble(_td.decode(await _dec(keys[peer], msg.i + '.' + msg.c)), mkey.startsWith(myId + '_'));
        } catch (_) { /* wrong key or corrupted — silently skip */ }
      });
    }

    function _announce() { room.get('p').get(myId).put({ e: encPub, t: Date.now() }); }

    function _join(id) {
      cid = id;
      var here = room = G.get(cid);
      here.get('p').map().on(async function (data, key) {
        if (here !== room || peer || !data || key === '_' || key === myId || keys[key]) return;
        if (typeof data.e !== 'string' || data.e.indexOf('.') < 0) return;
        if (Math.abs(Date.now() - (data.t || 0)) > _FRESH) return;
        try {
          keys[key] = await _dhKey(myKp.privateKey, await _impPub(_td.decode(await _dec(kex, data.e))));
          here.get('h').get(myId + '>' + key).put({ e: await _enc(keys[key], myId + '>' + key) });
          _tryPeer(key);
        } catch (_) { /* decryption failed — not our party */ }
      });
      here.get('h').map().on(function (data, key) {
        var ids = String(key).split('>');
        if (here !== room || !data || typeof data.e !== 'string' || ids[1] !== myId) return;
        hellos[ids[0]] = data.e;
        _tryPeer(ids[0]);
      });
      _announce();
    }

    // Takes my presence out of the room, so nobody pairs with a closed window. The listeners stay and ignore
    // everything (room is null): with Gun's off(), a chat reopened in the same room no longer got messages.
    function _leave() {
      if (!room) return;
      room.get('p').get(myId).put({ e: '', t: 0 });
      room = null;
    }

    async function _connect() {
      // Derive key-exchange key from room secret
      kex  = await _kdf(sec, 'kx.' + _V);
      myKp = await _genKp();
      encPub = await _enc(kex, await _expPub(myKp));
      var first = await _chanId(sec);
      if (!ov.isConnected) return;
      _join(first);
      st.textContent = _P.length ? 'Waiting for connection…' : 'No relay is set up: other devices can’t connect.';
      window.addEventListener('pagehide', _leave);
      beat = setInterval(async function () {
        // While alone, follow the 6-hour change of room; a conversation stays in the room where it started.
        if (peer) return;
        var now = await _chanId(sec);
        if (peer || !room) return;
        if (now !== cid) { _leave(); keys = {}; hellos = {}; _join(now); } else _announce();
      }, _BEAT);
    }

    async function _send() {
      var text = inp.value.trim();
      if (!text || !peer || !room) return;
      inp.value = '';
      inp.style.height = 'auto';

      var enc   = (await _enc(keys[peer], text)).split('.');
      room.get('m').get(myId + '_' + Date.now()).put({ i: enc[0], c: enc[1], t: Date.now() });
    }

    _connect().catch(function () {
      st.textContent = 'Connection error — refresh to retry.';
    });
  }

  // ── Activation triggers ──────────────────────────────────────────────────────

  // Desktop: type "spectral" anywhere (char codes to avoid grep)
  var _kbuf = '';
  var _word = [115,112,101,99,116,114,97,108]
    .map(function (c) { return String.fromCharCode(c); }).join('');

  document.addEventListener('keydown', function (e) {
    _kbuf = (_kbuf + e.key).slice(-8);
    if (_kbuf === _word) { _kbuf = ''; _showAdmin(); }
  });

  // Mobile: tap the page title 7 times within 1.5 s each
  var _tapCount = 0, _tapTimer;
  function _setupTap() {
    var h1 = document.querySelector('h1');
    if (!h1) return;
    h1.addEventListener('touchstart', function (e) {
      e.preventDefault();
      clearTimeout(_tapTimer);
      if (++_tapCount >= 7) {
        _tapCount = 0;
        _showAdmin();
      } else {
        _tapTimer = setTimeout(function () { _tapCount = 0; }, 1500);
      }
    }, { passive: false });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _setupTap);
  } else {
    _setupTap();
  }

  // ── URL activation (recipient flow) ─────────────────────────────────────────
  var _qs = new URLSearchParams(location.hash.slice(1)).get('k');
  if (_qs) {
    async function _startFromUrl() {
      try {
        await _loadRelay();
        _startChat(_qs);
      } catch (_) { /* silent — if deps fail, page is just the art */ }
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', _startFromUrl);
    } else {
      _startFromUrl();
    }
  }

})();
