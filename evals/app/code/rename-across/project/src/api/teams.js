import { teamOf } from "../users/teams.js";

export function handleTeam(params) {
  return { status: 200, body: { team: teamOf(Number(params.id)) } };
}
