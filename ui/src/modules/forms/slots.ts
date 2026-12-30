// The slots forms and their submissions fill in core's side panel (`ui/src/config.tsx`), in one
// module so they load together.
import { FormNew } from './FormNew.tsx';
import { FormActions, FormDetail, FormSubtitle, FormSummary, FormTitle } from './FormPanel.tsx';
import {
  SubmissionActions,
  SubmissionDetail,
  SubmissionSubtitle,
  SubmissionTitle,
} from './SubmissionPanel.tsx';

export const FormSlots = {
  Title: FormTitle,
  Subtitle: FormSubtitle,
  Summary: FormSummary,
  Actions: FormActions,
  Detail: FormDetail,
  New: FormNew,
};

export const SubmissionSlots = {
  Title: SubmissionTitle,
  Subtitle: SubmissionSubtitle,
  Actions: SubmissionActions,
  Detail: SubmissionDetail,
};
