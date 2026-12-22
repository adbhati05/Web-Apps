// Use local calendar boundaries so daylight saving changes don't shift a row into yesterday.
export const activityPeriod = (createdAt: string, now: Date) => {
    const date = new Date(createdAt);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (date >= today) return 'Today';

    // A week starts on Monday and can include the last few days of the previous month.
    const monday = new Date(today);
    monday.setDate(today.getDate() - (today.getDay() + 6) % 7);
    if (date >= monday) return 'This Week';

    const month = new Date(now.getFullYear(), now.getMonth(), 1);
    return date >= month ? 'This Month' : 'Older';
};
