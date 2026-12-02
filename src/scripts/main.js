import { initNavigation } from './navigation.js';

// type="module" запускается после разбора HTML, обязательное содержание уже в документе.
const navigation = document.querySelector('.site-navigation');

if (navigation) {
  try {
    if (!initNavigation(navigation)) {
      console.warn('Навигация оставлена в режиме без раскрытия: проверьте разметку и API браузера.');
    }
  } catch (error) {
    console.error('Не удалось включить раскрытие навигации. Ссылки оставлены видимыми.', error);
  }
}
