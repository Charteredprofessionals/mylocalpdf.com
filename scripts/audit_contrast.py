# WCAG 1.4.3 contrast audit for design tokens (scripts/audit_contrast.py)
# Computes contrast ratios for the token pairs actually used by the UI.

def srgb_to_lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def hex_to_rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def rel_lum(hexc):
    r, g, b = [srgb_to_lin(v) for v in hex_to_rgb(hexc)]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b

def ratio(fg, bg):
    l1, l2 = sorted([rel_lum(fg), rel_lum(bg)], reverse=True)
    return (l1 + 0.05) / (l2 + 0.05)

PAIRS = [
    # (theme, role, fg, bg, context) — post-Task-64 token values; the values
    # here MUST match src/styles/design-tokens.css (docs change together).
    ('dark',   'body text',        '#e2e8f0', '#0f172a', 'normal+large'),
    ('dark',   'text-muted',       '#8fa1bb', '#0f172a', 'hints/secondary'),
    ('dark',   'text-faint',       '#8292aa', '#0f172a', 'timestamps/meta'),
    ('dark',   'text-muted',       '#8fa1bb', '#131c31', 'panel secondary'),
    ('dark',   'text-faint',       '#8292aa', '#131c31', 'panel meta'),
    ('dark',   'text-faint',       '#8292aa', '#1e293b', 'elevated meta (worst)'),
    ('dark',   'text-muted',       '#8fa1bb', '#1e293b', 'elevated secondary'),
    ('dark',   'accent',           '#38bdf8', '#0f172a', 'links/active'),
    ('dark',   'btn text vs bg',   '#e2e8f0', '#1e293b', 'buttons'),
    ('dark',   'accent-text',      '#082032', '#38bdf8', 'accent buttons / skip link'),
    ('dark',   'danger',           '#f87171', '#0f172a', 'destructive text'),
    ('dark',   'warning',          '#fbbf24', '#0f172a', 'warning text'),
    ('dark',   'success',          '#4ade80', '#0f172a', 'success text'),
    ('light',  'body text',        '#16233b', '#eef2f7', 'normal+large'),
    ('light',  'text-muted',       '#5b6b82', '#ffffff', 'hints/secondary'),
    ('light',  'text-faint',       '#5f6f86', '#ffffff', 'timestamps/meta'),
    ('light',  'text-faint',       '#5f6f86', '#eef2f7', 'page bg meta (worst)'),
    ('light',  'accent',           '#0369a1', '#ffffff', 'links'),
    ('light',  'accent',           '#0369a1', '#eef2f7', 'links on page bg'),
    ('light',  'accent-text',      '#ffffff', '#0369a1', 'accent buttons / skip link'),
    ('light',  'btn text vs bg',   '#16233b', '#ffffff', 'buttons'),
    ('sepia',  'body text',        '#4f3d2a', '#f1e7d0', 'normal'),
    ('sepia',  'text-muted',       '#6e5a41', '#f1e7d0', 'secondary (worst)'),
    ('sepia',  'text-faint',       '#78634b', '#faf3e3', 'meta on panel'),
    ('sepia',  'text-faint',       '#78634b', '#f1e7d0', 'meta on page bg'),
    ('sepia',  'accent-text',      '#fffaf0', '#b45309', 'accent buttons / skip link'),
    ('nordic', 'body text',        '#e5e9f0', '#242933', 'normal'),
    ('nordic', 'text-muted',       '#aab4c2', '#242933', 'secondary'),
    ('nordic', 'text-muted',       '#aab4c2', '#3b4252', 'elevated secondary (worst)'),
    ('nordic', 'text-faint',       '#a6afbd', '#2b313d', 'meta on panel'),
    ('nordic', 'text-faint',       '#a6afbd', '#3b4252', 'elevated meta (worst)'),
    ('oled',   'body text',        '#ededed', '#000000', 'normal'),
    ('oled',   'text-muted',       '#8f8f8f', '#000000', 'secondary'),
    ('oled',   'text-faint',       '#828282', '#0a0a0a', 'meta on panel'),
    ('oled',   'text-faint',       '#828282', '#161616', 'elevated meta (worst)'),
]

AA_NORMAL, AA_LARGE = 4.5, 3.0
fails = 0
print(f"{'theme':7} {'role':16} {'ratio':>6}  AA  verdict")
print('-' * 62)
for theme, role, fg, bg, ctx in PAIRS:
    r = ratio(fg, bg)
    aa = 'PASS' if r >= AA_NORMAL else ('LARGE' if r >= AA_LARGE else 'FAIL')
    if r < AA_NORMAL:
        fails += 1
    print(f"{theme:7} {role:16} {r:6.2f}  {aa}  ({ctx})")
print('-' * 62)
print(f"pairs below 4.5:1 -> {fails} of {len(PAIRS)} (AA-normal)")

# ---------------------------------------------------------------------------
# Task 64 — proposed replacement tokens: must reach >= 4.5:1 on EVERY surface
# the token can sit on (page bg, panel, panel-2, elevated), and --accent must
# reach 4.5:1 with white text on it (accent buttons) and stay >= 4.5 as link
# text on its page/panel backgrounds.
CANDIDATES = [
    # theme, token, new value, all surfaces it can appear on
    ('dark',   'text-faint', '#8292aa', ['#0f172a', '#131c31', '#1a2439', '#1e293b']),
    ('light',  'text-faint', '#5f6f86', ['#ffffff', '#eef2f7', '#f6f8fb']),
    ('light',  'accent',     '#0369a1', ['#ffffff', '#eef2f7']),
    ('sepia',  'text-muted', '#6e5a41', ['#f1e7d0', '#faf3e3', '#f4ebd5', '#fffaf0']),
    ('sepia',  'text-faint', '#78634b', ['#faf3e3', '#f4ebd5', '#fffaf0', '#f1e7d0']),
    ('nordic', 'text-muted', '#aab4c2', ['#242933', '#2b313d', '#333b49', '#3b4252']),
    ('nordic', 'text-faint', '#a6afbd', ['#242933', '#2b313d', '#333b49', '#3b4252']),
    ('oled',   'text-faint', '#828282', ['#000000', '#0a0a0a', '#111111', '#161616']),
]

print()
print('Task 64 candidate verification (target >= 4.50 on every surface):')
ok = True
for theme, token, val, surfaces in CANDIDATES:
    ratios = [ratio(val, s) for s in surfaces]
    good = all(r >= 4.5 for r in ratios)
    ok = ok and good
    detail = ', '.join(f"{s}:{r:.2f}" for s, r in zip(surfaces, ratios))
    print(f"  {theme:7} {token:10} {val}  ->  {detail}  {'PASS' if good else 'FAIL'}")

# accent-text on the new light accent (accent buttons)
r = ratio('#ffffff', '#0369a1')
ok = ok and r >= 4.5
print(f"  light   accent-text #ffffff on #0369a1 -> {r:.2f}  {'PASS' if r >= 4.5 else 'FAIL'}")
print('ALL CANDIDATES PASS' if ok else 'SOME CANDIDATES FAIL')

# ---------------------------------------------------------------------------
# Solver: for each token, walk candidates (mix toward muted) until EVERY
# surface reaches >= 4.5; report the lightest passing value per hue family.
def mix(hexc, toward, t):
    a, b = hex_to_rgb(hexc), hex_to_rgb(toward)
    return '#%02x%02x%02x' % tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

SOLVER = [
    # theme, token, current, direction(muted value), surfaces
    ('dark',   'text-faint', '#64748b', '#8fa1bb', ['#0f172a', '#131c31', '#1a2439', '#1e293b']),
    ('light',  'text-faint', '#8c9bad', '#5b6b82', ['#ffffff', '#eef2f7', '#f6f8fb']),
    ('sepia',  'text-faint', '#a8927a', '#6e5a41', ['#faf3e3', '#f4ebd5', '#fffaf0', '#f1e7d0']),
    ('nordic', 'text-muted', '#9aa5b6', '#e5e9f0', ['#242933', '#2b313d', '#333b49', '#3b4252']),
    ('nordic', 'text-faint', '#6f7b8f', '#e5e9f0', ['#242933', '#2b313d', '#333b49', '#3b4252']),
    ('oled',   'text-faint', '#5c5c5c', '#8f8f8f', ['#000000', '#0a0a0a', '#111111', '#161616']),
]
print()
print('Solver — lightest passing value per token (worst-surface >= 4.5):')
for theme, token, cur, toward, surfaces in SOLVER:
    found = None
    for i in range(1, 101):
        t = i / 100.0
        cand = mix(cur, toward, t)
        if all(ratio(cand, s) >= 4.5 for s in surfaces):
            found = (cand, t)
            break
    if found:
        worst = min(ratio(found[0], s) for s in surfaces)
        print(f"  {theme:7} {token:10} -> {found[0]}  (mix {found[1]:.2f} toward {toward}, worst {worst:.2f})")
    else:
        print(f"  {theme:7} {token:10} -> NO PASSING MIX")

