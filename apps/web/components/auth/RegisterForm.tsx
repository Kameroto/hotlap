"use client";

import { useState } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  Eye,
  EyeOff,
  UserPlus,
} from "lucide-react";

import {
  useForm,
  type FieldError,
} from "react-hook-form";

import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

import {
  registerSchema,
  type RegisterFormValues,
} from "@/lib/auth-schema";

import { ApiClientError } from "@/lib/api/client";
import { useAuthStore } from "@/store/auth-store";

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
  const router = useRouter();

  const registerCustomer = useAuthStore(
    (state) => state.register,
  );

  const [showPassword, setShowPassword] =
    useState(false);

  const [
    showConfirmPassword,
    setShowConfirmPassword,
  ] = useState(false);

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
      password: "",
      confirmPassword: "",
      acceptTerms: false,
    },
  });

  async function submitRegistration(
    values: RegisterFormValues,
  ): Promise<void> {
    setSubmissionError(null);

    try {
      await registerCustomer({
        firstName: values.firstName,
        lastName: values.lastName,
        email: values.email,
        phone: values.phone,
        password: values.password,
      });

      toast.success(
        "Your HotLap account has been created.",
      );

      router.replace("/account");
      router.refresh();
    } catch (error) {
      const message =
        error instanceof ApiClientError
          ? error.message
          : "Unable to create your account. Please try again.";

      setSubmissionError(message);
    }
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

      <div>
        <label
          htmlFor="register-password"
          className="text-sm font-medium"
        >
          Password
        </label>

        <div className="relative">
          <input
            id="register-password"
            type={
              showPassword
                ? "text"
                : "password"
            }
            autoComplete="new-password"
            className={`${inputClassName} pr-11`}
            aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? "register-password-hint register-password-error" : "register-password-hint"}
            {...register("password")}
          />

          <button
            type="button"
            onClick={() =>
              setShowPassword(
                (currentValue) =>
                  !currentValue,
              )
            }
            aria-label={
              showPassword
                ? "Hide password"
                : "Show password"
            }
            className="absolute top-1/2 right-2 mt-1 grid size-8 -translate-y-1/2 place-items-center rounded text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary hover:text-foreground"
          >
            {showPassword ? (
              <EyeOff className="h-5 w-5" />
            ) : (
              <Eye className="h-5 w-5" />
            )}
          </button>
        </div>

        <FieldErrorMessage
          id="register-password-error"
            error={errors.password}
        />

        <p id="register-password-hint" className="hotlap-supporting-text mt-2 leading-5 text-muted-foreground">
          Use at least 8 characters with uppercase,
          lowercase, and a number.
        </p>
      </div>

      <div>
        <label
          htmlFor="register-confirm-password"
          className="text-sm font-medium"
        >
          Confirm password
        </label>

        <div className="relative">
          <input
            id="register-confirm-password"
            type={
              showConfirmPassword
                ? "text"
                : "password"
            }
            autoComplete="new-password"
            className={`${inputClassName} pr-11`}
            aria-invalid={Boolean(errors.confirmPassword)}
            aria-describedby={errors.confirmPassword ? "register-confirm-password-error" : undefined}
            {...register(
              "confirmPassword",
            )}
          />

          <button
            type="button"
            onClick={() =>
              setShowConfirmPassword(
                (currentValue) =>
                  !currentValue,
              )
            }
            aria-label={
              showConfirmPassword
                ? "Hide confirmation password"
                : "Show confirmation password"
            }
            className="absolute top-1/2 right-2 mt-1 grid size-8 -translate-y-1/2 place-items-center rounded text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary hover:text-foreground"
          >
            {showConfirmPassword ? (
              <EyeOff className="h-5 w-5" />
            ) : (
              <Eye className="h-5 w-5" />
            )}
          </button>
        </div>

        <FieldErrorMessage
          id="register-confirm-password-error"
          error={errors.confirmPassword}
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
