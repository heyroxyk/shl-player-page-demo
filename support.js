// A small stand-in for the design canvas runtime, so the mock-ups run as plain pages.
// It reads the page's own source (the browser's parser would move loop tags out of tables),
// renders the <x-dc> template from renderVals(), and re-renders on every setState.
(function () {
  'use strict';
  document.write('<style>x-dc{display:none!important}</style>');

  var VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, source: 1, track: 1, wbr: 1 };
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var EVENTS = { onClick: 'click', onChange: 'input', onKeyDown: 'keydown', onScroll: 'scroll', onInput: 'input' };
  var decoder = document.createElement('textarea');
  function decode(s) {
    if (s.indexOf('&') < 0) return s;
    decoder.innerHTML = s;
    return decoder.value;
  }

  // Parses well-formed markup (every element closed, every attribute quoted) into a plain tree.
  function parse(src) {
    var root = { tag: '#root', attrs: [], kids: [] }, stack = [root];
    var re = /<!--[\s\S]*?-->|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g;
    var attrRe = /([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g, m;
    while ((m = re.exec(src))) {
      var top = stack[stack.length - 1];
      if (m[1]) {
        var name = m[1].toLowerCase();
        for (var i = stack.length - 1; i > 0; i--) if (stack[i].tag.toLowerCase() === name) { stack.length = i; break; }
      } else if (m[2]) {
        var node = { tag: m[2], attrs: [], kids: [] }, a;
        attrRe.lastIndex = 0;
        while ((a = attrRe.exec(m[3] || ''))) node.attrs.push([a[1], decode(a[2] !== undefined ? a[2] : (a[3] !== undefined ? a[3] : ''))]);
        top.kids.push(node);
        if (!m[4] && !VOID[m[2].toLowerCase()]) stack.push(node);
      } else if (m[5]) {
        top.kids.push({ text: decode(m[5]) });
      }
    }
    return root;
  }

  var WHOLE = /^\s*\{\{\s*([\w.$]+)\s*\}\}\s*$/;
  var HOLE = /\{\{\s*([\w.$]+)\s*\}\}/g;
  function lookup(scope, path) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    var parts = path.split('.'), v = scope;
    for (var i = 0; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  function interp(s, scope) {
    return s.replace(HOLE, function (_, p) { var v = lookup(scope, p); return v == null ? '' : String(v); });
  }

  function render(node, scope, parent, inSvg) {
    if (node.text !== undefined) {
      parent.appendChild(document.createTextNode(node.text.indexOf('{{') < 0 ? node.text : interp(node.text, scope)));
      return;
    }
    var tag = node.tag.toLowerCase();
    if (tag === 'sc-if') {
      var cond = attr(node, 'value');
      var m = cond && cond.match(WHOLE);
      if (m && lookup(scope, m[1])) node.kids.forEach(function (k) { render(k, scope, parent, inSvg); });
      return;
    }
    if (tag === 'sc-for') {
      var lm = (attr(node, 'list') || '').match(WHOLE), as = attr(node, 'as');
      var list = lm ? lookup(scope, lm[1]) : null;
      (list || []).forEach(function (item, idx) {
        var s = Object.create(scope);
        s[as] = item; s.$index = idx;
        node.kids.forEach(function (k) { render(k, s, parent, inSvg); });
      });
      return;
    }
    var svg = inSvg || tag === 'svg';
    var el = svg ? document.createElementNS(SVG_NS, node.tag) : document.createElement(node.tag);
    node.attrs.forEach(function (pair) {
      var name = pair[0], raw = pair[1];
      if (name.indexOf('hint-') === 0) return;
      var whole = raw.match(WHOLE);
      if (EVENTS[name]) {
        var fn = whole ? lookup(scope, whole[1]) : null;
        if (typeof fn === 'function') el.addEventListener(EVENTS[name], fn);
        return;
      }
      var val = whole ? lookup(scope, whole[1]) : (raw.indexOf('{{') < 0 ? raw : interp(raw, scope));
      if (name === 'value' && (tag === 'input' || tag === 'textarea')) { el.value = val == null ? '' : String(val); return; }
      if (val === false || val == null) return;
      el.setAttribute(name === 'className' ? 'class' : name === 'htmlFor' ? 'for' : name, val === true ? '' : String(val));
    });
    node.kids.forEach(function (k) { render(k, scope, el, svg); });
    parent.appendChild(el);
  }
  function attr(node, name) {
    for (var i = 0; i < node.attrs.length; i++) if (node.attrs[i][0] === name) return node.attrs[i][1];
    return null;
  }

  function boot(src) {
    var body = src.slice(src.indexOf('<x-dc>') + 6, src.indexOf('</x-dc>'));
    var tree = parse(body);
    var mount = document.createElement('div');
    tree.kids.forEach(function (k) {
      if (k.tag && k.tag.toLowerCase() === 'helmet') {
        var holder = document.createElement('div');
        k.kids.forEach(function (h) { render(h, {}, holder, false); });
        while (holder.firstChild) document.head.appendChild(holder.firstChild);
      }
    });
    var tpl = tree.kids.filter(function (k) { return !(k.tag && k.tag.toLowerCase() === 'helmet'); });

    var sm = src.match(/<script type="text\/x-dc" data-dc-script data-props=(["'])([\s\S]*?)\1>([\s\S]*?)<\/script>/);
    var defs = JSON.parse(decode(sm[2])), props = {};
    Object.keys(defs).forEach(function (k) { if (k.charAt(0) !== '$') props[k] = defs[k].default; });

    var pending = false, inst;
    function DCLogic() { this.props = props; this.state = {}; }
    DCLogic.prototype.setState = function (patch) {
      this.state = Object.assign({}, this.state, typeof patch === 'function' ? patch(this.state) : patch);
      if (!pending) { pending = true; Promise.resolve().then(paint); }
    };
    DCLogic.prototype.forceUpdate = function () { paint(); };
    var Component = new Function('DCLogic', sm[3] + '\nreturn Component;')(DCLogic);
    inst = new Component();

    // Rebuilding the page drops focus and inner scroll, so both are carried across.
    function paint() {
      pending = false;
      var active = document.activeElement, focusId = active && active.id, caret = null;
      if (focusId && active.setSelectionRange) caret = [active.selectionStart, active.selectionEnd];
      var scrolls = [].map.call(mount.querySelectorAll('[data-tl-scroll],.vit'), function (b) { return [b.scrollTop, b.scrollLeft]; });
      var frag = document.createDocumentFragment(), vals = inst.renderVals();
      tpl.forEach(function (k) { render(k, vals, frag, false); });
      mount.replaceChildren(frag);
      [].forEach.call(mount.querySelectorAll('[data-tl-scroll],.vit'), function (b, i) { if (scrolls[i]) { b.scrollTop = scrolls[i][0]; b.scrollLeft = scrolls[i][1]; } });
      if (focusId) {
        var again = document.getElementById(focusId);
        if (again) { again.focus({ preventScroll: true }); if (caret && again.setSelectionRange) again.setSelectionRange(caret[0], caret[1]); }
      }
    }
    var xdc = document.querySelector('x-dc');
    xdc.parentNode.replaceChild(mount, xdc);
    paint();
  }

  document.addEventListener('DOMContentLoaded', function () {
    fetch(location.pathname, { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(boot)
      .catch(function (err) {
        document.body.textContent = 'This demo page could not load its own source (' + err.message + '). It needs to be opened from a web server, not as a local file.';
      });
  });
})();
