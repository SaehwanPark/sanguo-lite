const number = new Intl.NumberFormat("ko-KR");

export function formatNumber(value: number): string {
  return number.format(value);
}
