import { contactQueries, contactSearchQueries } from '@erxes/core-contract/client';
import {
  IconBuilding,
  IconBuildingStore,
  IconEye,
  IconSitemap,
  IconTag,
  IconUserCircle,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { ContactRelationInput, PanelField, PanelSection, type TContactKind } from 'erxes-ui';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { MembersField } from '~/shared/MembersField.tsx';
import { ReadOnly } from '~/shared/Panel.tsx';
import { PickerField, TagBadges, TagsField } from '~/shared/Pickers.tsx';
import { tagsOf } from '~/shared/reference.ts';
import { type Ticket, type TicketRow, type TicketRowActions, useEditTicket } from './queries.ts';

/** The organisation's ticket tags, as erxes-ui's tag lookups take them. */
export const ticketTags = tagsOf('ticket');

/** The organisation's departments or branches. */
export const useTeams = (kind: 'department' | 'branch') =>
  useQuery(orpc.teams.list.queryOptions({ input: { kind } })).data ?? [];

/** A ticket's or its draft's one customer or company: a link to them, and what picks another. */
export const ContactField = ({
  kind,
  value,
  onChange,
  readOnly = false,
}: {
  kind: TContactKind;
  value: string | null;
  onChange: (id: string | null) => void;
  readOnly?: boolean;
}) => {
  const scope = useId();

  return (
    <ContactRelationInput
      kind={kind}
      value={value ? [value] : []}
      multiple={false}
      scope={`frontline-contact.${scope}`}
      contacts={contactQueries}
      contactSearch={contactSearchQueries}
      onValueChange={readOnly ? undefined : ([id]) => onChange(id ?? null)}
    />
  );
};

/** The customer and company the ticket is about, from core. */
export const TicketContacts = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditTicket(ticket.id);

  return (
    <PanelSection title={t('contacts', 'Contacts')}>
      <PanelField icon={IconUserCircle} label={t('customer', 'Customer')} cell={false}>
        <ContactField
          kind="customer"
          value={ticket.customerId}
          onChange={(customerId) => edit({ customerId })}
          readOnly={!ticket.canEdit}
        />
      </PanelField>
      <PanelField
        icon={IconBuilding}
        label={t('company', 'Company')}
        cell={false}
        empty={!ticket.companyId}
      >
        <ContactField
          kind="company"
          value={ticket.companyId}
          onChange={(companyId) => edit({ companyId })}
          readOnly={!ticket.canEdit}
        />
      </PanelField>
    </PanelSection>
  );
};

/** A department or branch picked in place. */
export const TeamField = ({
  kind,
  label,
  value,
  onChange,
}: {
  kind: 'department' | 'branch';
  label: string;
  value: string | null;
  onChange: (id: string | null) => void;
}) => {
  const { t } = useTranslation('frontline');
  const teams = useTeams(kind);

  return (
    <PickerField
      label={label}
      placeholder={t('none', 'None')}
      display={<span className="truncate">{teams.find((team) => team.id === value)?.name}</span>}
      options={teams.map((team) => ({ value: team.id, label: team.name }))}
      value={value ? [value] : []}
      onValueChange={([id]) => onChange(id ?? null)}
      noneLabel={t('none', 'None')}
    />
  );
};

/** The ticket's tags as badges, on a list row or a board card; nothing when it has none. */
export const TicketTags = ({ tagIds, max }: { tagIds: string[]; max?: number }) => (
  <TagBadges tags={ticketTags} tagIds={tagIds} max={max} />
);

export const TicketTagCell = ({ ticket, act }: { ticket: TicketRow; act: TicketRowActions }) =>
  ticket.canEdit ? (
    <TagsField
      tags={ticketTags}
      value={ticket.tagIds}
      onChange={(tagIds) => act.edit(ticket.id, { tagIds })}
    />
  ) : (
    <TicketTags tagIds={ticket.tagIds} />
  );

/** Its tags, branch and department, and who follows it. */
export const TicketLabels = ({ ticket }: { ticket: Ticket }) => {
  const { t } = useTranslation('frontline');
  const edit = useEditTicket(ticket.id);

  return (
    <PanelSection title={t('labels', 'Labels')}>
      <ReadOnly when={!ticket.canEdit}>
        <PanelField icon={IconTag} label={t('tags', 'Tags')}>
          <TagsField
            tags={ticketTags}
            value={ticket.tagIds}
            onChange={(tagIds) => edit({ tagIds })}
          />
        </PanelField>
        <PanelField icon={IconBuildingStore} label={t('branch', 'Branch')} empty={!ticket.branchId}>
          <TeamField
            kind="branch"
            label={t('branch', 'Branch')}
            value={ticket.branchId}
            onChange={(branchId) => edit({ branchId })}
          />
        </PanelField>
        <PanelField
          icon={IconSitemap}
          label={t('department', 'Department')}
          empty={!ticket.departmentId}
        >
          <TeamField
            kind="department"
            label={t('department', 'Department')}
            value={ticket.departmentId}
            onChange={(departmentId) => edit({ departmentId })}
          />
        </PanelField>
      </ReadOnly>
      <PanelField
        icon={IconEye}
        label={t('followers', 'Followers')}
        cell={false}
        empty={ticket.subscribedUserIds.length === 0}
      >
        <MembersField
          label={t('followers', 'Followers')}
          value={ticket.subscribedUserIds}
          onValueChange={(subscribedUserIds) => edit({ subscribedUserIds })}
          readOnly={!ticket.canEdit}
        />
      </PanelField>
    </PanelSection>
  );
};
