import { z } from 'zod';
import type { FlightSearchQuery } from './types';

const airportCode = z
  .string({ required_error: 'Code aéroport requis' })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Code aéroport à 3 lettres');

const calendarDate = z
  .string({ required_error: 'Date requise', invalid_type_error: 'Date invalide' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date au format AAAA-MM-JJ')
  .refine(isCalendarDate, 'Date invalide');

const travelers = z
  .number({
    required_error: 'Nombre de voyageurs requis',
    invalid_type_error: 'Nombre de voyageurs invalide',
  })
  .int('Le nombre de voyageurs doit être un entier')
  .min(1, 'Au moins 1 voyageur')
  .max(9, '9 voyageurs au maximum');

export const flightSearchSchema = z
  .object({
    origin: airportCode,
    destination: airportCode,
    departureDate: calendarDate,
    tripType: z.enum(['one_way', 'round_trip'], {
      required_error: 'Type de trajet requis',
      invalid_type_error: 'Type de trajet invalide',
    }),
    returnDate: calendarDate.optional(),
    travelers,
  })
  .superRefine((value, context) => {
    if (value.origin === value.destination) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['destination'],
        message: 'La destination doit être différente du départ',
      });
    }

    if (value.tripType === 'round_trip' && value.returnDate === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['returnDate'],
        message: 'La date de retour est requise',
      });
    }

    if (
      value.tripType === 'round_trip' &&
      value.returnDate !== undefined &&
      value.returnDate < value.departureDate
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['returnDate'],
        message: 'La date de retour doit être le jour du départ ou après',
      });
    }
  });

export type FlightSearchInput = z.infer<typeof flightSearchSchema>;

export function toFlightQuery(input: FlightSearchInput): FlightSearchQuery {
  if (input.tripType === 'round_trip') {
    if (!input.returnDate) {
      throw new Error('Date de retour manquante');
    }

    return {
      origin: input.origin,
      destination: input.destination,
      departureDate: input.departureDate,
      tripType: 'round_trip',
      returnDate: input.returnDate,
      travelers: input.travelers,
    };
  }

  return {
    origin: input.origin,
    destination: input.destination,
    departureDate: input.departureDate,
    tripType: 'one_way',
    travelers: input.travelers,
  };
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
