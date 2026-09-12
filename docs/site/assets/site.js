/*
 * Flamme documentation site: the small amount of browser behaviour the static pages need.
 *
 * Everything here is progressive enhancement. With JavaScript disabled the site still reads:
 * the theme falls back to the system preference (the inline boot script in <head> only writes
 * an attribute), the sidebar and the "on this page" list are plain anchors, and every code
 * block is highlighted in the HTML. This file adds copy buttons, persistence, the scroll
 * spy and the search filter.
 */
(function () {
  'use strict';

  var root = document.documentElement;

  // -------------------------------------------------------------------------------------
  // Copy to clipboard, on every generated code block.
  // -------------------------------------------------------------------------------------

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    // The site is served over plain HTTP in local use, where the async clipboard API is
    // unavailable; the execCommand path is the fallback for exactly that case.
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      document.body.appendChild(area);
      area.select();
      try {
        if (document.execCommand('copy')) resolve();
        else reject(new Error('copy was refused'));
      } catch (error) {
        reject(error);
      } finally {
        document.body.removeChild(area);
      }
    });
  }

  function wireCopyButtons() {
    var buttons = document.querySelectorAll('.code-copy');
    for (var index = 0; index < buttons.length; index += 1) {
      buttons[index].addEventListener('click', function (event) {
        var button = event.currentTarget;
        var text = button.getAttribute('data-copy') || '';
        copyText(text).then(
          function () {
            button.classList.add('is-copied');
            var label = button.querySelector('.code-copy-text');
            if (label) label.textContent = 'Copied';
            window.setTimeout(function () {
              button.classList.remove('is-copied');
              if (label) label.textContent = 'Copy';
            }, 1400);
          },
          function () {
            var label = button.querySelector('.code-copy-text');
            if (label) label.textContent = 'Press Ctrl+C';
          },
        );
      });
    }
  }

  // -------------------------------------------------------------------------------------
  // Theme: stored choice wins, otherwise the system preference, live.
  // -------------------------------------------------------------------------------------

  var themeQuery = window.matchMedia('(prefers-color-scheme: dark)');

  function applyTheme(theme, source) {
    root.dataset.theme = theme;
    root.dataset.themeSource = source;
  }

  function wireThemeToggle() {
    var toggle = document.querySelector('[data-theme-toggle]');
    if (!toggle) return;
    toggle.addEventListener('click', function () {
      var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next, 'stored');
      try {
        localStorage.setItem('flamme-theme', next);
      } catch (error) {
        /* storage is unavailable: the choice lasts for this page view only */
      }
    });
    // Follow the system while the reader has not chosen explicitly.
    themeQuery.addEventListener('change', function (event) {
      if (root.dataset.themeSource !== 'stored') {
        applyTheme(event.matches ? 'dark' : 'light', 'system');
      }
    });
  }

  // -------------------------------------------------------------------------------------
  // Mobile navigation toggle.
  // -------------------------------------------------------------------------------------

  function wireNavToggle() {
    var toggle = document.querySelector('.nav-toggle');
    if (!toggle) return;
    toggle.addEventListener('click', function () {
      var open = root.dataset.navOpen !== 'true';
      root.dataset.navOpen = open ? 'true' : 'false';
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // -------------------------------------------------------------------------------------
  // "On this page": mark the section the reader is in.
  // -------------------------------------------------------------------------------------

  function wireScrollSpy() {
    var links = document.querySelectorAll('.toc-list a');
    if (links.length === 0 || !('IntersectionObserver' in window)) return;

    var byId = {};
    var targets = [];
    for (var index = 0; index < links.length; index += 1) {
      var id = decodeURIComponent(links[index].getAttribute('href').slice(1));
      var heading = document.getElementById(id);
      if (heading) {
        byId[id] = links[index];
        targets.push(heading);
      }
    }

    var active = null;
    var visible = {};

    function paint() {
      var best = null;
      var bestTop = Number.POSITIVE_INFINITY;
      for (var i = 0; i < targets.length; i += 1) {
        var id = targets[i].id;
        if (visible[id]) {
          var top = targets[i].getBoundingClientRect().top;
          if (top < bestTop) {
            bestTop = top;
            best = id;
          }
        }
      }
      if (best === null) return;
      if (active !== null && byId[active]) byId[active].classList.remove('is-active');
      active = best;
      if (byId[active]) byId[active].classList.add('is-active');
    }

    var observer = new IntersectionObserver(
      function (entries) {
        for (var i = 0; i < entries.length; i += 1) {
          visible[entries[i].target.id] = entries[i].isIntersecting;
        }
        paint();
      },
      { rootMargin: '-72px 0px -70% 0px', threshold: [0, 1] },
    );
    for (var t = 0; t < targets.length; t += 1) observer.observe(targets[t]);
  }

  // -------------------------------------------------------------------------------------
  // Search: a build-time index of page titles and headings, filtered in the browser.
  // -------------------------------------------------------------------------------------

  var searchState = { items: [], index: -1, results: [] };

  function score(item, query) {
    var title = item.title.toLowerCase();
    var at = title.indexOf(query);
    if (at === -1) return -1;
    // A title that starts with the query beats one that merely contains it; a heading beats
    // its page title, because a section is a more precise answer than a whole page.
    return (item.pageLevel ? 40 : 0) + at;
  }

  function renderResults(container, query) {
    container.textContent = '';
    if (query.length === 0) {
      container.hidden = true;
      return;
    }
    if (searchState.results.length === 0) {
      var empty = document.createElement('p');
      empty.className = 'search-empty';
      empty.textContent = 'No section matches "' + query + '".';
      container.appendChild(empty);
      container.hidden = false;
      return;
    }
    for (var i = 0; i < searchState.results.length; i += 1) {
      var item = searchState.results[i];
      var link = document.createElement('a');
      link.className = 'search-result' + (i === searchState.index ? ' is-active' : '');
      link.href = './' + item.href;
      var page = document.createElement('span');
      page.className = 'search-page';
      page.textContent = item.page;
      var title = document.createElement('span');
      title.className = 'search-title';
      title.textContent = item.title;
      link.appendChild(page);
      link.appendChild(title);
      container.appendChild(link);
    }
    container.hidden = false;
  }

  function wireSearch() {
    var input = document.querySelector('[data-search-input]');
    var container = document.querySelector('[data-search-results]');
    if (!input || !container) return;

    fetch('./assets/search-index.json')
      .then(function (response) {
        return response.ok ? response.json() : [];
      })
      .then(function (items) {
        searchState.items = Array.isArray(items) ? items : [];
      })
      .catch(function () {
        searchState.items = [];
      });

    function search() {
      var query = input.value.trim().toLowerCase();
      if (query.length === 0 || searchState.items.length === 0) {
        searchState.results = [];
        searchState.index = -1;
        renderResults(container, query.length === 0 ? '' : query);
        return;
      }
      var scored = [];
      for (var i = 0; i < searchState.items.length; i += 1) {
        var value = score(searchState.items[i], query);
        if (value >= 0) scored.push({ item: searchState.items[i], value: value });
      }
      scored.sort(function (a, b) {
        return a.value - b.value;
      });
      searchState.results = scored.slice(0, 12).map(function (entry) {
        return entry.item;
      });
      searchState.index = searchState.results.length > 0 ? 0 : -1;
      renderResults(container, query);
    }

    input.addEventListener('input', search);
    input.addEventListener('focus', search);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (searchState.results.length === 0) return;
        event.preventDefault();
        var delta = event.key === 'ArrowDown' ? 1 : -1;
        searchState.index =
          (searchState.index + delta + searchState.results.length) % searchState.results.length;
        renderResults(container, input.value.trim().toLowerCase());
      } else if (event.key === 'Enter') {
        var choice = searchState.results[searchState.index];
        if (choice) window.location.href = './' + choice.href;
      } else if (event.key === 'Escape') {
        container.hidden = true;
        input.blur();
      }
    });

    document.addEventListener('click', function (event) {
      if (!container.contains(event.target) && event.target !== input) container.hidden = true;
    });

    // `/` focuses the field, the convention a documentation site is expected to follow.
    document.addEventListener('keydown', function (event) {
      var tag = document.activeElement ? document.activeElement.tagName : '';
      if (event.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        event.preventDefault();
        input.focus();
      }
    });
  }

  function boot() {
    wireCopyButtons();
    wireThemeToggle();
    wireNavToggle();
    wireScrollSpy();
    wireSearch();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
