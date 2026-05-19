import { z } from 'zod'

export const dashboardSettingsSchema = z
  .object({
    squadId: z.string().uuid('Squad invalido.'),
    targetFirstResponseMinutes: z.coerce
      .number()
      .int('Use minutos inteiros.')
      .min(1, 'A meta minima e 1 minuto.')
      .max(1440, 'A meta maxima e 24 horas.'),
    warningOpenPerMember: z.coerce
      .number()
      .min(0, 'A carga de atencao nao pode ser negativa.')
      .max(999, 'A carga de atencao esta muito alta.'),
    criticalOpenPerMember: z.coerce
      .number()
      .min(0, 'A carga critica nao pode ser negativa.')
      .max(999, 'A carga critica esta muito alta.'),
    warningFailedMessages: z.coerce
      .number()
      .int('Use numeros inteiros.')
      .min(0, 'Falhas de atencao nao podem ser negativas.')
      .max(999, 'Falhas de atencao estao muito altas.'),
    criticalFailedMessages: z.coerce
      .number()
      .int('Use numeros inteiros.')
      .min(0, 'Falhas criticas nao podem ser negativas.')
      .max(999, 'Falhas criticas estao muito altas.'),
    showResponseTimeCard: z.boolean(),
    showOpenConversationsCard: z.boolean(),
    showSlaTriggeredCard: z.boolean(),
    showSlaActiveCard: z.boolean(),
    showCharts: z.boolean(),
    showAgentRanking: z.boolean(),
  })
  .refine((value) => value.warningOpenPerMember <= value.criticalOpenPerMember, {
    path: ['criticalOpenPerMember'],
    message: 'A carga critica precisa ser maior ou igual a carga de atencao.',
  })
  .refine((value) => value.warningFailedMessages <= value.criticalFailedMessages, {
    path: ['criticalFailedMessages'],
    message: 'Falhas criticas precisam ser maiores ou iguais ao alerta.',
  })

export type DashboardSettingsFormValues = z.infer<typeof dashboardSettingsSchema>
