"use client";

import { useState } from "react";

import Link from "next/link";

import {
  UserPlus,
} from "lucide-react";

import {
  useForm,
  type FieldError,
} from "react-hook-form";

import { zodResolver } from "@hookform/resolvers/zod";

import { Button } from "@/components/ui/button";

import {
  registerSchema,
  type RegisterFormValues,
} from "@/lib/auth-schema";

import { ApiClientError, registerUser } from "@/lib/api/client";

type FieldErrorMessageProps = {
  error?: FieldError;
  id: string;
};

function FieldErrorMessage({
  error,
  id,
}: FieldErrorMessageProps) {
  if (!error?.message) {
    return null;
  }

  return (
    <p id={id} className="mt-1 text-sm text-red-400">
      {error.message}
    </p>
  );
}

const inputClassName =
  "mt-2 h-11 w-full rounded-lg border bg-background px-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

export default function RegisterForm() {
  const [submitted, setSubmitted] = useState(false);

  const [
    submissionError,
    setSubmissionError,
  ] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: {
      errors,
      isSubmitting,
    },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),

    defaultValues: {
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      acceptTerms: false,
    },
  });

  async function submitRegistration(
    values: RegisterFormValues,
  ): Promise<void> {
    setSubmissionError(null);

    try {
      await registerUser({
        firstName: values.firstName,
        lastName: values.lastName,
        email: values.email,
        phone: values.phone,
      });

      setSubmitted(true);
    } catch (error) {
      const message =
        error instanceof ApiClientError
          ? error.message
          : "Unable to create your account. Please try again.";

      setSubmissionError(message);
    }
  }

  if (submitted) {
    return <div className="space-y-4">
      <p role="status">If registration can proceed, check your email for instructions to set your password.</p>
      <Link href="/login" className="underline">Return to Login</Link>
    </div>;
  }

  return (
    <form
      onSubmit={handleSubmit(
        submitRegistration,
      )}
      noValidate
      className="space-y-5"
    >
      {submissionError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {submissionError}
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label
            htmlFor="register-first-name"
            className="text-sm font-medium"
          >
            First name
          </label>

          <input
            id="register-first-name"
            autoComplete="given-name"
            className={inputClassName}
            aria-invalid={Boolean(errors.firstName)}
            aria-describedby={errors.firstName ? "register-first-name-error" : undefined}
            {...register("firstName")}
          />

          <FieldErrorMessage
            id="register-first-name-error"
            error={errors.firstName}
          />
        </div>

        <div>
          <label
            htmlFor="register-last-name"
            className="text-sm font-medium"
          >
            Last name
          </label>

          <input
            id="register-last-name"
            autoComplete="family-name"
            className={inputClassName}
            aria-invalid={Boolean(errors.lastName)}
            aria-describedby={errors.lastName ? "register-last-name-error" : undefined}
            {...register("lastName")}
          />

          <FieldErrorMessage
            id="register-last-name-error"
            error={errors.lastName}
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="register-email"
          className="text-sm font-medium"
        >
          Email address
        </label>

        <input
          id="register-email"
          type="email"
          autoComplete="email"
          className={inputClassName}
          aria-invalid={Boolean(errors.email)}
          aria-describedby={errors.email ? "register-email-error" : undefined}
          {...register("email")}
        />

        <FieldErrorMessage
          id="register-email-error"
          error={errors.email}
        />
      </div>

      <div>
        <label
          htmlFor="register-phone"
          className="text-sm font-medium"
        >
          Mobile number
        </label>

        <input
          id="register-phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          placeholder="10-digit Indian mobile number"
          className={inputClassName}
          aria-invalid={Boolean(errors.phone)}
          aria-describedby={errors.phone ? "register-phone-error" : undefined}
          {...register("phone")}
        />

        <FieldErrorMessage
          id="register-phone-error"
          error={errors.phone}
        />
      </div>

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          aria-invalid={Boolean(errors.acceptTerms)}
          aria-describedby={errors.acceptTerms ? "register-terms-error" : undefined}
          {...register("acceptTerms")}
        />

        <span>
          I agree to the HotLap terms and privacy
          policy.
        </span>
      </label>

      <FieldErrorMessage
        id="register-terms-error"
          error={errors.acceptTerms}
      />

      <Button
        type="submit"
        size="lg"
        disabled={isSubmitting}
        className="w-full"
      >
        <UserPlus className="h-5 w-5" />

        {isSubmitting
          ? "Creating Account..."
          : "Create Account"}
      </Button>

      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-semibold text-red-400 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}
