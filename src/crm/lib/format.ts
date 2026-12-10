export const today = new Date();
export const formatCurrency = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(value);
export const formatDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" }).format(new Date(value));
export const formatDateTime = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
export const isOverdue = (value: string) => {
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  return new Date(value).getTime() < endOfToday.getTime();
};
export const daysSince = (value: string) => Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 86400000));
export const toInputDate = (value?: string) => (value ? new Date(value).toISOString().slice(0, 10) : "");
export const fromInputDate = (value: string) => (value ? new Date(`${value}T12:00:00`).toISOString() : "");
export const whatsappUrl = (phone: string) => {
  const digits = phone.replace(/\D/g, "");
  const withCountryCode = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${withCountryCode}`;
};
