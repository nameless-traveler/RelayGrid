export const packageName = '@relaygrid/db';

export {
  checkDatabase,
  createDatabase,
  type CreateDatabaseOptions,
  type Database,
  type DatabaseConnection,
} from './client.js';
export {
  migrationsFolder,
  runMigrations,
  runtimeRoleName,
  setRuntimeRolePassword,
} from './migrations.js';
export {
  withContext,
  type DatabaseContext,
  type Transaction,
} from './context.js';
export {
  withOutbox,
  type DomainEvent,
  type EventContext,
  type EventRecorder,
} from './outbox.js';
export {
  createActivityRepository,
  type ActivityContext,
  type ActivityEvent,
  type ActivityListing,
  type ActivityRepository,
  type ActivityRow,
} from './repositories/activity.js';
export {
  createCheckpointRepository,
  noDueDateKey,
  type Checkpoint,
  type CheckpointChanges,
  type CheckpointCommandName,
  type CheckpointCommandResult,
  type CheckpointContext,
  type CheckpointPage,
  type CheckpointProblem,
  type CheckpointRepository,
  type CreateCheckpointResult,
  type NewCheckpoint,
  type UpdateCheckpointResult,
} from './repositories/checkpoints.js';
export {
  createDependencyRepository,
  lockDependencyGraph,
  type AddDependencyResult,
  type CheckpointDependency,
  type Dependency,
  type DependencyContext,
  type DependencyDirection,
  type DependencyPage,
  type DependencyRepository,
  type NewDependency,
  type RemoveDependencyResult,
} from './repositories/dependencies.js';
export {
  findDependencyProblem,
  type DependencyEdge,
  type DependencyProblem,
} from './repositories/dependency-rules.js';
export {
  createDecisionRepository,
  type Decision,
  type DecisionCommand,
  type DecisionKey,
  type DecisionRepository,
} from './repositories/decisions.js';
export {
  type Evidence,
  type OwnedRecord,
  type RecordRepository,
  type RecordChanges,
  type RecordCommandResult,
  type RecordInput,
  type RecordPage,
  type RecordProblem,
  type RemoveRecordResult,
  type SaveRecordResult,
} from './repositories/owned-records.js';
export {
  createReadinessFactsRepository,
  type CheckpointReadinessFacts,
  type DeliveryMapFacts,
  type InitiativeReadinessFacts,
  type MapCheckpointFacts,
  type MemberWorkFacts,
  type ReadinessFactsRepository,
} from './repositories/readiness-facts.js';
export {
  createReadinessCheckRepository,
  type ReadinessCheck,
  type ReadinessCheckCommand,
  type ReadinessCheckKey,
  type ReadinessCheckRepository,
} from './repositories/readiness-checks.js';
export {
  createInitiativeRepository,
  datesOrdered,
  type CreateInitiativeResult,
  type Initiative,
  type InitiativeChanges,
  type InitiativeContext,
  type InitiativePage,
  type InitiativeProblem,
  type InitiativeRepository,
  type NewInitiative,
  type UpdateInitiativeResult,
} from './repositories/initiatives.js';
export {
  createOrganizationRepository,
  type CreateOrganizationInput,
  type CreateOrganizationResult,
  type MemberPage,
  type OrganizationMember,
  type OrganizationRepository,
  type OrganizationSummary,
} from './repositories/organizations.js';
export {
  createWorkstreamRepository,
  type CreateWorkstreamResult,
  type NewWorkstream,
  type UpdateWorkstreamResult,
  type Workstream,
  type WorkstreamChanges,
  type WorkstreamContext,
  type WorkstreamPage,
  type WorkstreamProblem,
  type WorkstreamRepository,
} from './repositories/workstreams.js';
export {
  createOutboxRelay,
  type OutboxRelay,
  type PendingEvent,
  type RelayBatch,
} from './outbox-relay.js';
export {
  createNotificationRepository,
  emailRequested,
  type EmailReminder,
  type SendReminder,
  type NotificationAudience,
  type NotificationRepository,
  type NotifiedEvent,
} from './repositories/notifications.js';
export {
  createInboxRepository,
  type InboxContext,
  type InboxEntry,
  type InboxRepository,
  type NotificationChoices,
} from './repositories/inbox.js';
export {
  createInvitationRepository,
  type Invitation,
  type InvitationOffer,
  type InvitationPage,
  type InvitationRefusal,
  type InvitationRepository,
  type Invitee,
  type InviteRefusal,
  type InviteResult,
  type NewInvitation,
  type WithdrawResult,
} from './repositories/invitations.js';
export {
  invitableRoles,
  invitationLimits,
  type InvitationLimits,
} from './repositories/membership-rules.js';
export {
  createMemberRepository,
  type FormerMember,
  type MemberDetails,
  type MemberRefusal,
  type MemberRepository,
} from './repositories/members.js';
export { type UnfinishedWork } from './repositories/unfinished-work.js';
export * from './schema.js';
export * as schema from './schema.js';
export {
  createAttachmentRepository,
  createUploadScanRepository,
  scanRequested,
  type Attachment,
  type AttachmentRepository,
  type AttachmentStatus,
  type OwnUpload,
  type PendingScan,
  type UploadScanRepository,
  type CreateAttachmentResult,
  type NewAttachment,
  type StoredAttachment,
  type UploadRefusal,
  type UploadScope,
} from './repositories/attachments.js';
