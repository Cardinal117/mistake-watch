"use client";

import { useId, type ComponentProps, type SyntheticEvent } from "react";

import { Input } from "@/components/ui/input";
import { normalizeDisplayName } from "@/lib/identity/display-name";

type DisplayNameInputProps = Pick<
  ComponentProps<typeof Input>,
  "className" | "label" | "maxLength" | "placeholder"
>;

function validateInput(event: SyntheticEvent<HTMLInputElement>) {
  const input = event.currentTarget;
  try {
    normalizeDisplayName(input.value);
    input.setCustomValidity("");
  } catch (error) {
    input.setCustomValidity((error as Error).message);
  }
}

export function DisplayNameInput(props: DisplayNameInputProps) {
  const id = useId();
  return (
    <Input
      {...props}
      id={id}
      name="display-name"
      required
      hint="1–80 characters; extra spaces are trimmed."
      aria-description="1–80 characters; extra spaces are trimmed."
      onInput={validateInput}
      onBlur={validateInput}
      onInvalid={validateInput}
    />
  );
}
