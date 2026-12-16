import { z, ZodError } from 'zod';

const personName = (label: string) =>
  z
    .string({ required_error: `${label} requis` })
    .trim()
    .min(1, `${label} requis`)
    .max(80, '80 caractères au maximum')
    .regex(/^[\p{L}][\p{L}\s'’-]*$/u, 'Caractères invalides');

const birthDate = z
  .string({ required_error: 'Date de naissance requise' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date au format AAAA-MM-JJ')
  .refine(isCalendarDate, 'Date invalide')
  .refine(isPlausibleBirthDate, 'Date de naissance invalide');

const travelerSchema = z.object({
  givenName: personName('Prénom'),
  familyName: personName('Nom'),
  birthDate,
});

export const bookingRequestSchema = z.object({
  quoteToken: z
    .string({ required_error: 'Offre requise' })
    .trim()
    .min(1, 'Offre requise'),
  contact: z.object({
    email: z
      .string({ required_error: 'E-mail requis' })
      .trim()
      .email('E-mail invalide')
      .max(254, 'E-mail trop long'),
    phone: z
      .string({ required_error: 'Téléphone requis' })
      .trim()
      .regex(/^\+?[0-9][0-9\s().-]{6,18}$/, 'Téléphone invalide'),
  }),
  travelers: z
    .array(travelerSchema, { required_error: 'Voyageurs requis' })
    .min(1, 'Au moins 1 voyageur')
    .max(9, '9 voyageurs au maximum'),
  demoIncrease: z.boolean().optional(),
});

export type BookingRequest = z.infer<typeof bookingRequestSchema>;

export function fieldErrors(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : 'form';
    if (fields[key] === undefined) {
      fields[key] = issue.message;
    }
  }
  return fields;
}

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isPlausibleBirthDate(value: string): boolean {
  if (!isCalendarDate(value)) {
    return false;
  }
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  if (value > todayIso) {
    return false;
  }
  const oldest = new Date(Date.UTC(today.getUTCFullYear() - 120, today.getUTCMonth(), today.getUTCDate()));
  const oldestIso = oldest.toISOString().slice(0, 10);
  return value >= oldestIso;
}
