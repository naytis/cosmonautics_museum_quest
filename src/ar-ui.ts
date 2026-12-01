import type { StationId } from './mission';
import type { TrackingOptions } from './ar-view';

const placements = {
  satellite: { targetIndex: 0, scale: .13, lift: .115 },
  capsule: { targetIndex: 1, scale: .17, lift: .015 },
  'star-map': { targetIndex: 2, scale: 1 / 2.58, lift: -.02 / 2.58 },
} satisfies Record<StationId, Omit<TrackingOptions, 'trackingChanged'>>;

export function trackingOptions(id: StationId, trackingChanged: TrackingOptions['trackingChanged']): TrackingOptions {
  return { ...placements[id], trackingChanged };
}

export function scanPrompt(id: StationId) {
  return id === 'star-map'
    ? 'Наведи камеру на табличку карты под углом 45°. Держи телефон перед её поверхностью, чтобы были видны все углы.'
    : 'Положи табличку горизонтально и наведи камеру сверху. Удерживай изображение в кадре.';
}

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
    : 'Не удалось запустить AR. Проверь камеру или открой станцию в 3D-демо.';
}
