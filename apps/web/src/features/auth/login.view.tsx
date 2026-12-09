import { Field, Form, createForm } from "@formisch/solid/v2";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { loginSchema } from "@testate/shared";

import Banner from "@/components/banner.tsx";
import Button from "@/components/button.tsx";
import CompanyFooter from "@/components/company-footer.tsx";
import FieldError from "@/components/field-error.tsx";
import Icon from "@/components/icon.tsx";
import FieldLabel from "@/components/field-label.tsx";
import Input from "@/components/input.tsx";
import LayerCard from "@/components/layer-card.tsx";
import Logo from "@/components/logo.tsx";
import { Eyebrow } from "@/components/page-header.tsx";
import { createLoginPresenter } from "./auth.presenter.ts";

/**
 * The sign-in form, and the reference for every other form in the app: one valibot schema from
 * `@testate/shared` drives the fields, their messages and the submitted values, so nothing about
 * the shape is written twice. See the `formisch-forms` skill.
 */
export default function LoginView(props: { next: string }): JSX.Element {
  const presenter = createLoginPresenter(() => props.next);
  const form = createForm({ schema: loginSchema });
  return (
    // GitHub's sign-in: the mark above a narrow card, nothing else on the page. The page centres
    // this, so there is no padding here pushing it off the middle.
    <section class="grid w-full max-w-[340px] gap-6">
      <div class="grid justify-items-center gap-3 text-center">
        <Logo class="h-12 w-12 text-accent" label="Testate" />
        <span class="text-2xl font-semibold tracking-tight text-heading">
          Test<span class="text-success">ate</span>
        </span>
        <Eyebrow>Git for your test database</Eyebrow>
      </div>
      <LayerCard class="grid gap-4 px-6 py-5">
        <h1 class="text-lg font-semibold tracking-tight text-heading">Sign in</h1>
        <Form of={form} class="grid gap-4" onSubmit={(input) => presenter.submit(input)}>
          <Field of={form} path={["username"]}>
            {(field) => (
              <label class="grid content-start gap-1.5 text-base">
                <FieldLabel required>Username</FieldLabel>
                <Input
                  {...field.props}
                  required
                  type="text"
                  autocomplete="username"
                  autofocus
                  value={field.input}
                  variant={field.errors ? "error" : "default"}
                  aria-invalid={field.errors ? "true" : undefined}
                />
                <FieldError message={field.errors?.[0]} />
              </label>
            )}
          </Field>
          <Field of={form} path={["password"]}>
            {(field) => (
              <label class="grid content-start gap-1.5 text-base">
                <FieldLabel required>Password</FieldLabel>
                <Input
                  {...field.props}
                  required
                  type="password"
                  autocomplete="current-password"
                  value={field.input}
                  variant={field.errors ? "error" : "default"}
                  aria-invalid={field.errors ? "true" : undefined}
                />
                <FieldError message={field.errors?.[0]} />
              </label>
            )}
          </Field>
          {/* What the server said, which is never a field's fault: a wrong password, a locked
              account, an address over its guess budget. */}
          <Show when={presenter.error()}>
            {(message) => <Banner variant="error">{message()}</Banner>}
          </Show>
          <Button type="submit" variant="primary" disabled={presenter.busy()}>
            <Show when={presenter.busy()}>
              <Icon name="loader-circle" class="h-3.5 w-3.5 animate-spin" />
            </Show>
            {presenter.busy() ? "Signing in..." : "Sign in"}
          </Button>
        </Form>
      </LayerCard>
      <CompanyFooter />
    </section>
  );
}
