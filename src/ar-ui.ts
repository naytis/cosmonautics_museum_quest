export function arErrorMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Доступ к камере запрещён. Разреши его в настройках браузера и открой AR заново.';
    }
    if (error.name === 'NotFoundError' || error.name === 'NotReadableError') {
      return 'Камера недоступна. Проверь подключение и закрой приложения, которые её используют.';
    }
  }
  return error instanceof Error && error.message.startsWith('Для камеры')
    ? error.message
    : 'Не удалось запустить AR. Проверь камеру и попробуй открыть её снова.';
}
