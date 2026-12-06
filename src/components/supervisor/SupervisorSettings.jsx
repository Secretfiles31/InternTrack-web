import StaffSettings from '../shared/StaffSettings';

export default function SupervisorSettings(props) {
  return <StaffSettings {...props} storageKey="supervisorTextSize" avatarPrefix="sup" lockDepartment />;
}
