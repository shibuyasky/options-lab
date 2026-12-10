export function currency(value,code='USD') {
  if(value===null || value===undefined || value==='' || !Number.isFinite(Number(value)))return '?';
  try{return new Intl.NumberFormat('en-US',{style:'currency',currency:code || 'USD',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value));}
  catch{return '?';}
}
export function quantity(value) {
  if(value===null || value===undefined || value==='' || !Number.isFinite(Number(value)))return '?';
  return new Intl.NumberFormat('en-US',{maximumFractionDigits:8}).format(Number(value));
}
export function accountLabel(account) {
  const digits = String(account?.number ?? '').replace(/[^a-z0-9]/gi, '');
  const suffix = (digits || String(account?.id ?? '')).slice(-4);
  const name = account?.name || 'Brokerage account';
  return suffix ? name + ' (****' + suffix + ')' : name;
}
