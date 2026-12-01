BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[AppealEventSchedule] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [AppealEventSchedule_id_df] DEFAULT newid(),
    [eventId] NVARCHAR(1000) NOT NULL,
    [caseReference] NVARCHAR(1000) NOT NULL,
    [status] NVARCHAR(1000) NOT NULL,
    [startDate] DATETIME2,
    [attempts] INT NOT NULL CONSTRAINT [AppealEventSchedule_attempts_df] DEFAULT 0,
    [lastAttemptAt] DATETIME2,
    [completedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AppealEventSchedule_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [AppealEventSchedule_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [AppealEventSchedule_eventId_key] UNIQUE NONCLUSTERED ([eventId])
);

-- CreateTable
CREATE TABLE [dbo].[AppealEventSchedulingLock] (
    [id] INT NOT NULL,
    [lockedAt] DATETIME2 NOT NULL,
    CONSTRAINT [AppealEventSchedulingLock_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AppealEventSchedule_status_idx] ON [dbo].[AppealEventSchedule]([status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AppealEventSchedule_caseReference_idx] ON [dbo].[AppealEventSchedule]([caseReference]);

-- AddForeignKey
ALTER TABLE [dbo].[AppealEventSchedule] ADD CONSTRAINT [AppealEventSchedule_eventId_fkey] FOREIGN KEY ([eventId]) REFERENCES [dbo].[AppealEvent]([eventId]) ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
