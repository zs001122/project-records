import { reactive } from 'vue';

export const toasts = reactive([]);
let sequence = 0;

export function dismiss(id) {
  const index = toasts.findIndex(item => item.id === id);
  if (index >= 0) toasts.splice(index, 1);
}

export function toast(message, type = 'info', duration = 3200) {
  const id = ++sequence;
  toasts.push({ id, message, type });
  if (duration) setTimeout(() => dismiss(id), duration);
}
export const toastSuccess = message => toast(message, 'success');
export const toastError = message => toast(message, 'error', 5000);
