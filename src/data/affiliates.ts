import { Lang } from '../i18n/I18nContext';

export interface AffiliatePartner {
  id: 'binance' | 'okx';
  name: string;
  code: string;
  urlZh: string;
  urlEn: string;
  ctaZh: string;
  ctaEn: string;
}

export const AFFILIATE_PARTNERS: AffiliatePartner[] = [
  {
    id: 'binance',
    name: 'Binance',
    code: '506347018',
    urlZh: 'https://www.bsmkweb.net/register?ref=506347018',
    urlEn: 'https://www.binance.com/register?ref=506347018',
    ctaZh: '在 Binance 上实战',
    ctaEn: 'Trade on Binance',
  },
  {
    id: 'okx',
    name: 'OKX',
    code: 'NSYOQ3JP',
    urlZh: 'https://www.mitkzrhvxpw.net/join/NSYOQ3JP',
    urlEn: 'https://www.okx.com/join/NSYOQ3JP',
    ctaZh: '在 OKX 上实战',
    ctaEn: 'Trade on OKX',
  },
];

export function getAffiliateUrl(partner: AffiliatePartner, lang: Lang): string {
  return lang === 'en' ? partner.urlEn : partner.urlZh;
}
