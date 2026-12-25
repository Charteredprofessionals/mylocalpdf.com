// Task 97 harness init script — registered via `agent-browser --init-script`
// BEFORE the first navigation, so it wraps window.fetch inside the page.
//
// Purpose: headless Chrome 158 hard-blocks page-initiated requests to
// 127.0.0.1 (Local Network Access permission, auto-denied headless — no
// prompt to accept). Real users see Chrome's one-time "allow access to your
// local network" prompt and proceed. The HELPER side of the wire contract is
// verified against real sockets by scripts/verify_bridge_autostart.py; this
// stub lets the e2e verify the APP side (auto-probe wiring, hint copy,
// identity population) against the exact same JSON contract.
//
// Toggle with:  window.__task97MockOn = true|false
(() => {
  const REAL = window.fetch.bind(window);
  const MOCK = {
    ok: true,
    name: 'pdfbridge',
    version: '1.1.0-mock',
    identities: [{
      id: 'MOCK-IDENTITY-1',
      cn: 'Mock Bridge Identity',
      issuer: 'Mock Issuer CA',
      notAfter: '2030-01-01T00:00:00Z',
      cert: 'TU9DSy1DRVJULURFUi1CWVRFUy1GT1ItSEFSTkVTUw==',
    }],
  };
  window.__task97MockOn = false;
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (window.__task97MockOn && url.indexOf('127.0.0.1:9475/bridge/v1/health') >= 0) {
      return Promise.resolve(new Response(JSON.stringify(MOCK), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Private-Network': 'true',
        },
      }));
    }
    return REAL(input, init);
  };
})();
