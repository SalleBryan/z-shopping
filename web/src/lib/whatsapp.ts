/** A link that opens WhatsApp with a text, for this number or for a contact picked there. */
export const whatsApp = (text: string, phone = '') => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
