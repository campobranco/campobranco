export const formatRelativeDate = (date: Date): string => {
    const now = new Date();
    // Reset hours to compare just dates for more intuitive "days ago"
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());

    const diffTime = Math.abs(today.getTime() - target.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    // Futuro usa o mesmo cálculo do passado, sobre a data espelhada em torno de hoje
    const isFuture = target.getTime() > today.getTime();
    const past = isFuture
        ? new Date(today.getFullYear(), today.getMonth(), today.getDate() - diffDays)
        : date;
    const phrase = (value: number, singular: string, plural: string) => {
        const magnitude = `${value} ${value === 1 ? singular : plural}`;
        return isFuture ? `em ${magnitude}` : `${magnitude} atrás`;
    };

    const dateString = date.toLocaleDateString('pt-BR');
    let relativeString = '';

    if (diffDays <= 30) {
        relativeString = phrase(diffDays, 'dia', 'dias');
        if (diffDays === 0) relativeString = 'hoje';
    } else if (diffDays <= 365) {
        // Use simpler month calculation for user friendliness
        let months = (now.getFullYear() - past.getFullYear()) * 12 + (now.getMonth() - past.getMonth());
        // Adjust if day of month hasn't passed yet
        if (now.getDate() < past.getDate()) months--;

        if (months < 1) months = 1; // Fallback for edge cases just over 30 days

        relativeString = phrase(months, 'mês', 'meses');
    } else {
        let years = now.getFullYear() - past.getFullYear();
        // Adjust if date hasn't passed yet in the current year
        const currentMonth = now.getMonth();
        const targetMonth = past.getMonth();
        if (currentMonth < targetMonth || (currentMonth === targetMonth && now.getDate() < past.getDate())) {
            years--;
        }

        if (years < 1) years = 1; // Should technically be months logic above, but fail-safe

        relativeString = phrase(years, 'ano', 'anos');
    }

    return `${dateString} (${relativeString})`;
};
