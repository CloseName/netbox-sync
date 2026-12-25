import { localize } from '../ui/localize.ts';
const reasons: Record<string, string> = {
  get PROVIDER_COMPLETE_NETBOX_VISIBILITY_REQUIRED() {
    return localize(
      'Check importer visibility in NetBox.',
      'Импортёр не видит все необходимые объекты NetBox. Проверьте ограничения прав просмотра.',
    );
  },
  get PROVIDER_NATIVE_SCOPE_CONFLICT() {
    return localize(
      'Placement or ownership conflict.',
      'Ресурс конфликтует с областью размещения или владения существующей карточки.',
    );
  },
  get PROVIDER_PLACEMENT_IDENTITY_REQUIRED() {
    return localize('Insufficient placement data.', 'Недостаточно данных для определения размещения ресурса.');
  },
  get PROVIDER_IDENTITY_INVALID() {
    return localize('Invalid resource identifier.', 'Идентификатор ресурса не прошёл проверку.');
  },
  get DATABASE_CONSTRAINT() {
    return localize('Database constraint violation.', 'NetBox отклонил запись из-за ограничения базы данных.');
  },
  get OBJECT_VALIDATION() {
    return localize('Object validation failed in NetBox.', 'Поля объекта не прошли проверку NetBox.');
  },
  get INPUT_OR_POLICY_REJECTED() {
    return localize(
      'Import data or matching policy rejected.',
      'Данные импорта или правила сопоставления не прошли проверку.',
    );
  },
  get INPUT_SHAPE_INVALID() {
    return localize('Invalid import structure.', 'Структура данных не соответствует ожидаемой схеме импорта.');
  },
  get POLICY_REJECTED() {
    return localize('Object protection policy rejected the write.', 'Запись запрещена правилами защиты объектов.');
  },
  get PERMISSION_DENIED() {
    return localize('Insufficient importer permissions.', 'У импортёра недостаточно прав.');
  },
  get PROVIDER_NATIVE_PERMISSIONS_REQUIRED() {
    return localize(
      'Insufficient permissions to create Selectel resources.',
      'Не хватает прав для создания ресурсов Selectel.',
    );
  },
  get PROVIDER_ACCOUNT_MISMATCH() {
    return localize('Request and account mismatch.', 'Аккаунт в данных не совпадает с аккаунтом запроса.');
  },
  get PROVIDER_NONCE_CONFLICT() {
    return localize(
      'Run ID already used by another request.',
      'Идентификатор запуска уже связан с другим запросом.',
    );
  },
  get PROVIDER_ACCOUNT_DELETED() {
    return localize('Import blocked for deleted account.', 'Аккаунт ранее удалён; импорт запрещён.');
  },
  get PROVIDER_HISTORICAL_RUN_RETIRED() {
    return localize('Historical run retired.', 'Старый запуск закрыт для повторной записи.');
  },
  get PROVIDER_REVIEW_STALE() {
    return localize('Data changed since review.', 'Данные изменились после проверки.');
  },
  get PROVIDER_FIELD_OWNED() {
    return localize('Another source owns this field.', 'Поле принадлежит другому источнику данных.');
  },
  get PROVIDER_PROJECTION_UNCLAIMED() {
    return localize('Field ownership unconfirmed.', 'Нет подтверждённого права обновлять поле ресурса.');
  },
  get PROVIDER_IPAM_FIELD_OWNED() {
    return localize(
      'Another source protects this network field.',
      'Сетевое поле защищено другим источником данных.',
    );
  },
};
export function selectelImportReason(code?: string): string {
  return code
    ? reasons[code] ||
        localize(
          'Guard rejected the import. Reason unavailable.',
          'Guard отклонил импорт; подробная причина не установлена.',
        )
    : localize('Reason not specified.', 'Причина не уточнена.');
}
