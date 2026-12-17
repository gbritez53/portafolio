import type { APIRoute } from "astro";
import { claimTeamMember, getTeamMember, takenTeamMembers } from "@/lib/server/client-access";
import { fail, ok, readBody } from "@/lib/server/http";
import { getTurso } from "@/lib/turso";

export const prerender = false;

const dbError = (error: unknown) => {
  console.error("Team member error:", error);
  return fail("No se pudo comprobar quién eres del equipo.", 503);
};

// Quien es el usuario dentro del equipo: decide que clientes ve. Se elige una sola vez.
export const GET: APIRoute = async ({ locals }) => {
  try {
    const database = await getTurso();
    const [teamMember, taken] = await Promise.all([getTeamMember(database, locals.userId!), takenTeamMembers(database)]);
    return ok({ teamMember, taken });
  } catch (error) {
    return dbError(error);
  }
};

export const POST: APIRoute = async ({ request, locals }) => {
  const body = await readBody(request);
  const teamMember = body && typeof body === "object" ? (body as { teamMember?: unknown }).teamMember : undefined;
  if (typeof teamMember !== "string" || teamMember.length > 64) return fail("Persona del equipo no válida.", 400);

  try {
    const database = await getTurso();
    const result = await claimTeamMember(database, locals.userId!, teamMember);
    if (result === "invalid") return fail("Persona del equipo no válida.", 400);
    if (result === "already_linked") return fail("Ya elegiste quién eres; no se puede cambiar desde el panel.", 409);
    if (result === "taken") return fail("Otro usuario ya es esa persona del equipo.", 409);
    return ok({ teamMember });
  } catch (error) {
    return dbError(error);
  }
};
