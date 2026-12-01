SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

ALTER TABLE dbo.users ADD
    entra_tenant_id UNIQUEIDENTIFIER NULL,
    entra_object_id UNIQUEIDENTIFIER NULL;

ALTER TABLE dbo.users
ALTER COLUMN password_hash NVARCHAR(255) NULL;

EXEC sys.sp_executesql N'
ALTER TABLE dbo.users
ADD CONSTRAINT CK_users_entra_identity
CHECK (
    (entra_tenant_id IS NULL AND entra_object_id IS NULL)
    OR
    (entra_tenant_id IS NOT NULL AND entra_object_id IS NOT NULL)
);

CREATE UNIQUE INDEX UX_users_entra_identity
ON dbo.users(entra_tenant_id, entra_object_id)
WHERE entra_tenant_id IS NOT NULL
AND entra_object_id IS NOT NULL;
';

COMMIT TRANSACTION;
