/*
 * A 404 boundary. `notFound()` resolves to the nearest one of these, and a root
 * boundary alone does not serve a throw from inside a nested dynamic route —
 * so the routes that can 404 each carry one, all rendering the same screen.
 */

import { NotFoundScreen } from "@/components/not-found-screen";

export default function NotFound() {
  return <NotFoundScreen />;
}
