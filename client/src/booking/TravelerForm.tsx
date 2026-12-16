import type { Dispatch, FormEvent, ReactNode, SetStateAction } from 'react';
import Alert from '../ui/Alert.tsx';
import { btnPrimary, btnText, fieldInput, panel } from '../ui/styles.ts';
import type { ContactInput, TravelerInput } from './api.ts';

type TravelerFormProps = {
  travelers: TravelerInput[];
  contact: ContactInput;
  errors: Record<string, string>;
  onTravelers: Dispatch<SetStateAction<TravelerInput[]>>;
  onContact: Dispatch<SetStateAction<ContactInput>>;
  onClearError: (name: string) => void;
  onBack: () => void;
  onSubmit: () => void;
};

export default function TravelerForm({
  travelers,
  contact,
  errors,
  onTravelers,
  onContact,
  onClearError,
  onBack,
  onSubmit,
}: TravelerFormProps) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  function updateTraveler(index: number, patch: Partial<TravelerInput>) {
    onTravelers((current) => current.map((traveler, travelerIndex) => (
      travelerIndex === index ? { ...traveler, ...patch } : traveler
    )));
  }

  return (
    <form className="mx-auto max-w-3xl px-4 pb-10" noValidate onSubmit={submit}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Voyageurs</h2>
        <button className={btnText} type="button" onClick={onBack}>
          Retour aux offres
        </button>
      </div>
      {errors.travelers && (
        <div className="mb-3">
          <Alert>{errors.travelers}</Alert>
        </div>
      )}
      <div className="space-y-4">
        {travelers.map((traveler, index) => (
          <fieldset key={index} className={`${panel} p-4`}>
            <legend className="px-1 text-sm font-semibold">Voyageur {index + 1}</legend>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field error={errors[`travelers.${index}.givenName`]} id={`given-${index}`} label="Prénom">
                <input
                  id={`given-${index}`}
                  autoComplete="given-name"
                  aria-invalid={errors[`travelers.${index}.givenName`] ? true : undefined}
                  aria-describedby={errors[`travelers.${index}.givenName`] ? `given-${index}-error` : undefined}
                  className={fieldInput}
                  value={traveler.givenName}
                  onChange={(event) => {
                    updateTraveler(index, { givenName: event.target.value });
                    onClearError(`travelers.${index}.givenName`);
                  }}
                />
              </Field>
              <Field error={errors[`travelers.${index}.familyName`]} id={`family-${index}`} label="Nom">
                <input
                  id={`family-${index}`}
                  autoComplete="family-name"
                  aria-invalid={errors[`travelers.${index}.familyName`] ? true : undefined}
                  aria-describedby={errors[`travelers.${index}.familyName`] ? `family-${index}-error` : undefined}
                  className={fieldInput}
                  value={traveler.familyName}
                  onChange={(event) => {
                    updateTraveler(index, { familyName: event.target.value });
                    onClearError(`travelers.${index}.familyName`);
                  }}
                />
              </Field>
              <Field error={errors[`travelers.${index}.birthDate`]} id={`birth-${index}`} label="Date de naissance">
                <input
                  id={`birth-${index}`}
                  aria-invalid={errors[`travelers.${index}.birthDate`] ? true : undefined}
                  aria-describedby={errors[`travelers.${index}.birthDate`] ? `birth-${index}-error` : undefined}
                  className={fieldInput}
                  type="date"
                  value={traveler.birthDate}
                  onChange={(event) => {
                    updateTraveler(index, { birthDate: event.target.value });
                    onClearError(`travelers.${index}.birthDate`);
                  }}
                />
              </Field>
            </div>
          </fieldset>
        ))}
        <fieldset className={`${panel} p-4`}>
          <legend className="px-1 text-sm font-semibold">Contact</legend>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field error={errors['contact.email']} id="contact-email" label="E-mail">
              <input
                id="contact-email"
                autoComplete="email"
                aria-invalid={errors['contact.email'] ? true : undefined}
                aria-describedby={errors['contact.email'] ? 'contact-email-error' : undefined}
                className={fieldInput}
                inputMode="email"
                type="email"
                value={contact.email}
                onChange={(event) => {
                  onContact((current) => ({ ...current, email: event.target.value }));
                  onClearError('contact.email');
                }}
              />
            </Field>
            <Field error={errors['contact.phone']} id="contact-phone" label="Téléphone">
              <input
                id="contact-phone"
                autoComplete="tel"
                aria-invalid={errors['contact.phone'] ? true : undefined}
                aria-describedby={errors['contact.phone'] ? 'contact-phone-error' : undefined}
                className={fieldInput}
                inputMode="tel"
                type="tel"
                value={contact.phone}
                onChange={(event) => {
                  onContact((current) => ({ ...current, phone: event.target.value }));
                  onClearError('contact.phone');
                }}
              />
            </Field>
          </div>
        </fieldset>
      </div>
      <button className={`${btnPrimary} mt-4 w-full px-6 text-base sm:w-auto`} type="submit">
        Continuer
      </button>
    </form>
  );
}

function Field({
  children,
  error,
  id,
  label,
}: {
  children: ReactNode;
  error?: string;
  id: string;
  label: string;
}) {
  return (
    <label className="block text-sm" htmlFor={id}>
      <span className="mb-1 block text-muted">{label}</span>
      {children}
      {error && (
        <span className="mt-1 block text-xs text-danger" id={`${id}-error`}>
          {error}
        </span>
      )}
    </label>
  );
}
