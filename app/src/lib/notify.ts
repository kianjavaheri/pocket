/** iPhone: the message inside the app is all there is. (With Pocket closed it would take Apple's push service.) */
export const canNotify = false;
export const useNotifications = Object.assign(() => ({ on: false }), { getState: () => ({ on: false }) });
export async function setNotifications(_on: boolean): Promise<void> {}
export async function notify(_title: string, _body: string): Promise<void> {}
