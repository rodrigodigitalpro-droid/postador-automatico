/**
 * Converte array de horarios "HH:MM" para cron expressions "MM HH * * *".
 * Cada cron dispara diariamente no horario especificado.
 */
export function hoursToCrons(horarios: string[]): string[] {
  return horarios.map((horario) => {
    const [hh, mm] = horario.split(":").map(Number);
    return `${mm} ${hh} * * *`;
  });
}
