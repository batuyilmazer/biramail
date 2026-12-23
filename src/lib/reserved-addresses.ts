import type { App } from '../db/schema.js'
import { baseDomain } from './base-domain.js'
import { brandName, PRODUCT } from './brand.js'
import { ApiError } from './errors.js'

/**
 * Names on the shared base domain that look official (`noreply@`, `iletisim@`, `hr@`). Only the
 * operator's own apps may hold them; apps opened with a developer invite (a pass) may not.
 * English and Turkish; written without `.`, `-` and `_`, which are ignored when comparing.
 */
const NAMES = `
  noreply donotreply yanitlama cevaplama bounce bounces notification notifications notify bildirim
  bildirimler alert alerts uyari uyarilar mailer daemon auto system sistem robot bot

  contact contactus iletisim info bilgi hello hi hey merhaba selam mail email eposta posta office
  ofis team ekip takim reception resepsiyon

  support destek help yardim helpdesk service servis hizmet customer customerservice musteri
  musterihizmetleri feedback geribildirim oneri sikayet complaints ticket tickets

  it bt bilgiislem tech teknik dev developer developers gelistirici ops devops engineering status
  durum api mcp bugs monitoring

  admin administrator yonetici yonetim root sysadmin webmaster moderator operator owner test demo
  server dns noc ftp www web webmail smtp imap pop3

  security guvenlik cert soc phishing fraud spam trust verify verification dogrulama onay confirm
  account accounts hesap login giris signup kayit password sifre auth sso

  hr ik insankaynaklari career careers kariyer job jobs recruiting cv staj internship

  billing fatura finance finans accounting muhasebe payment payments odeme invoice invoices receipt
  refund iade payroll bordro

  sales satis order orders siparis shop store magaza reservation rezervasyon booking delivery
  teslimat kargo kurye menu purchasing satinalma

  marketing pazarlama news newsletter bulten haber press basin media medya pr social sosyal
  community topluluk event events etkinlik campaign kampanya partner partners partnership isbirligi
  sponsor affiliate blog

  legal hukuk privacy gizlilik kvkk gdpr dpo compliance copyright dmca terms

  ceo cto cfo coo founder kurucu director mudur patron
`

const plain = (s: string) => s.toLowerCase().replace(/[._-]/g, '')

const RESERVED: ReadonlySet<string> = new Set(NAMES.trim().split(/\s+/))

/** Whether `<localPart>@<base domain>` is kept for the operator; includes the install's own names. */
export function isReservedBaseAddress(localPart: string): boolean {
  const name = plain(localPart)
  if (RESERVED.has(name) || name === PRODUCT || name === plain(brandName())) return true
  const base = baseDomain()
  return base !== undefined && (name === plain(base) || base.split('.').includes(name))
}

/** Refuses a reserved base domain address for an app that belongs to a developer invite. */
export function assertBaseAddressAllowed(app: App, localPart: string): void {
  if (app.ownerPassId && isReservedBaseAddress(localPart)) {
    const message = `${localPart}@${baseDomain() ?? ''} is reserved for the operator`
    throw new ApiError(422, 'reserved_address', message, [{ path: 'local_part', message }])
  }
}
