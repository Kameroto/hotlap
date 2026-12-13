# HotLap Frontend Design System

## Design Philosophy

HotLap should feel:

- Fast
- Premium
- Motorsport-inspired
- Minimal
- Modern

The UI should emphasize products rather than excessive decoration.

---

## Color Palette

Primary:
- Racing Red

Secondary:
- Carbon Black

Accent:
- Electric Blue

Background:
- White

Text:
- Near Black

Success:
- Green

Warning:
- Amber

Error:
- Red

---

## Typography

Rubik is the body font, Tomorrow is the heading and wordmark font, and Geist Mono is used for code and identifiers. Next.js sets their CSS variables on the document root. The font stacks end in explicit system fallbacks.

## Business information

About, Contact and the footer read the public business settings endpoint. The footer uses active catalogue categories with active products. Contact keeps links to orders, account details, shipping and returns. The settings editor under **Admin → Business settings** previews the published fields while they are being edited. Saving publishes them immediately. Leave optional channels blank to hide them.

Use the searchable timezone selector to set a business timezone. Its GMT offset reflects the date when the editor opens. Kolkata is offered as a suggestion and becomes a draft selection when an operator chooses it. Add a weekly schedule to set one opening and closing time per open day. Copy timings to other open days, or clear the schedule to return to any previously published hours. On the storefront, consecutive days with the same schedule share one line.

The floating WhatsApp shortcut appears on public information and browsing pages when WhatsApp is configured. Product details, cart, checkout, sign-in, account and admin screens keep their existing controls. Inline contact links remain available on Contact and in the footer.

---

## Border Radius

Small
Medium
Large

---

## Shadows

Soft
Medium
Large

---

## Responsive Breakpoints

Mobile

Tablet

Laptop

Desktop

Ultra Wide
