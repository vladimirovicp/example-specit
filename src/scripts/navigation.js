// Порог совпадает с $navigation-breakpoint в src/styles/_tokens.scss.
const WIDE_NAVIGATION = '(min-width: 48rem)';
const initialized = new WeakSet();

export function initNavigation(root) {
  if (!root || initialized.has(root)) return false;

  const button = root.querySelector('.site-navigation__toggle');
  const links = root.querySelector('.site-navigation__links');
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const firstLink = links?.querySelector('a[href]');

  // При неполной разметке/неподдерживаемом API остаётся CSS fallback T009.
  if (
    button?.tagName !== 'BUTTON' || button.disabled || !firstLink || !links.id ||
    /\s/.test(links.id) || doc.getElementById(links.id) !== links ||
    button.parentElement !== links.parentElement ||
    typeof view?.matchMedia !== 'function' || typeof view.AbortController !== 'function'
  ) {
    return false;
  }

  // SCSS использует sibling-селектор: кнопка должна предшествовать списку.
  let sibling = button.nextElementSibling;
  while (sibling && sibling !== links) sibling = sibling.nextElementSibling;
  if (sibling !== links) return false;

  const wide = view.matchMedia(WIDE_NAVIGATION);
  if (typeof wide.addEventListener !== 'function') return false;

  const controller = new view.AbortController();
  const options = { signal: controller.signal };
  const setExpanded = (expanded) => button.setAttribute('aria-expanded', String(expanded));
  let buttonHadFocus = doc.activeElement === button;

  function onButtonFocus() {
    buttonHadFocus = true;
  }

  function onButtonBlur(event) {
    // CSS может скрыть кнопку раньше события matchMedia.change. При обычном
    // уходе фокуса (Tab, клик, выход из вкладки) переносить его впоследствии нельзя.
    buttonHadFocus = wide.matches && event.relatedTarget === null;
  }

  function onToggle() {
    if (wide.matches) return;
    const expanded = button.getAttribute('aria-expanded') !== 'true';
    button.focus();
    setExpanded(expanded);
  }

  function onKeydown(event) {
    if (
      event.key !== 'Escape' || wide.matches ||
      button.getAttribute('aria-expanded') !== 'true'
    ) {
      return;
    }

    event.preventDefault();
    // Сначала переносим фокус, затем скрываем содержащий его список.
    button.focus();
    setExpanded(false);
  }

  function onWidthChange() {
    if (wide.matches) {
      const moveFocus = doc.activeElement === button ||
        (buttonHadFocus && doc.activeElement === doc.body);
      setExpanded(true);
      if (moveFocus) firstLink.focus();
      buttonHadFocus = false;
    } else {
      // Не прячем ссылку, на которой пользователь уже находится с клавиатуры.
      setExpanded(links.contains(doc.activeElement));
    }
  }

  try {
    button.addEventListener('click', onToggle, options);
    button.addEventListener('focus', onButtonFocus, options);
    button.addEventListener('blur', onButtonBlur, options);
    root.addEventListener('keydown', onKeydown, options);
    wide.addEventListener('change', onWidthChange, options);

    button.type = 'button';
    button.setAttribute('aria-controls', links.id);
    setExpanded(wide.matches || links.contains(doc.activeElement));
    // Видимость списка регулирует только CSS, без hidden/tabindex/aria-hidden.
    links.hidden = false;
    button.hidden = false;
    // Последний шаг: только теперь CSS может показать кнопку и свернуть ссылки.
    root.setAttribute('data-enhanced', 'true');
    initialized.add(root);
    return true;
  } catch (error) {
    controller.abort();
    root.removeAttribute('data-enhanced');
    links.hidden = false;
    button.hidden = true;
    button.removeAttribute('aria-expanded');
    throw error;
  }
}
