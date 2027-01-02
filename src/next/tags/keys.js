// A text field has the keys.
export const isTyping = () => !!document.activeElement?.matches?.('input:not([type=file]), textarea');
